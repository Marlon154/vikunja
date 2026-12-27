// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// Package geocoder finds the coordinates of an address through the service configured by the admin.
package geocoder

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/modules/keyvalue"
	"code.vikunja.io/api/pkg/utils"
	"code.vikunja.io/api/pkg/version"
)

const (
	maxResults = 5
	// The most a place can store as its address.
	maxAddressLength = 500
	maxResponseSize  = 1 << 20
	requestTimeout   = 10 * time.Second
	cacheTTL         = 24 * time.Hour
	cachePrefix      = "geocoder_result_"

	// The public Nominatim allows one request per second for the whole application.
	requestInterval = time.Second
	maxWait         = 5 * time.Second
)

var (
	errUnknownType   = errors.New("unknown " + string(config.PlacesGeocoderType))
	errInvalidURL    = errors.New("invalid " + string(config.PlacesGeocoderURL))
	errInvalidAnswer = errors.New("could not read the answer of the geocoder")
	errStatus        = errors.New("the geocoder answered with status")
)

// Result is an address with its coordinates.
type Result struct {
	Address   string  `json:"address" doc:"The full address as the geocoder writes it."`
	Latitude  float64 `json:"latitude" doc:"The latitude in degrees."`
	Longitude float64 `json:"longitude" doc:"The longitude in degrees."`
}

func (r *Result) valid() bool {
	// Written so that NaN is not valid.
	return r.Address != "" &&
		r.Latitude >= -90 && r.Latitude <= 90 &&
		r.Longitude >= -180 && r.Longitude <= 180
}

type searcher struct {
	// Not an http.Client: its errors contain the URL and with it the query, and it would follow a redirect
	// and send the query to a host the admin did not configure.
	transport http.RoundTripper
	timeout   time.Duration
	limiter   *limiter
}

var defaultSearcher = sync.OnceValue(func() *searcher {
	return &searcher{
		// Needs no SSRF guard, because requests only go to the host configured by the admin.
		transport: utils.NewUnguardedHTTPClient().Transport,
		timeout:   requestTimeout,
		limiter:   newLimiter(requestInterval, maxWait),
	}
})

// Enabled returns whether a geocoder is configured.
func Enabled() bool {
	return config.PlacesGeocoderURL.GetString() != ""
}

// Search returns the best matches for an address, or an empty slice if there are none.
func Search(ctx context.Context, query string) ([]Result, error) {
	return defaultSearcher().search(ctx, query)
}

// The query says where users live or go, so neither the query nor the response may end up in the log.
func (s *searcher) search(ctx context.Context, query string) ([]Result, error) {
	query = strings.Join(strings.Fields(query), " ")
	if query == "" {
		return []Result{}, nil
	}

	if cached, exists := cachedResults(query); exists {
		return cached, nil
	}

	results, err := s.fetch(ctx, query)
	if err != nil {
		var limited *ErrGeocoderRateLimited
		if errors.As(err, &limited) {
			log.Warningf("Address search failed: %s", err)
			return nil, limited
		}
		// When the user is gone there is nothing wrong with the geocoder.
		if ctx.Err() == nil {
			log.Errorf("Address search failed: %s", err)
		}
		return nil, &ErrGeocoderUnavailable{Err: err}
	}

	return results, nil
}

func cachedResults(query string) ([]Result, bool) {
	cached := []Result{}
	exists, err := keyvalue.GetWithValue(cacheKey(query), &cached)
	if err != nil {
		log.Errorf("Could not read an address search from the cache: %s", err)
		return nil, false
	}
	// The memory store hands out what it stores.
	return slices.Clone(cached), exists
}

// Hashed, so that redis does not hold what users typed.
func cacheKey(query string) string {
	return cachePrefix + utils.Sha256Hex(strings.Join([]string{
		config.PlacesGeocoderType.GetString(),
		config.PlacesGeocoderURL.GetString(),
		strings.ToLower(query),
	}, "\n"))
}

func clean(found []Result) []Result {
	results := make([]Result, 0, maxResults)
	for _, result := range found {
		if address := []rune(result.Address); len(address) > maxAddressLength {
			result.Address = string(address[:maxAddressLength])
		}
		if result.valid() && len(results) < maxResults {
			results = append(results, result)
		}
	}
	return results
}

func configuredProvider() (provider, *url.URL, error) {
	base, err := url.Parse(config.PlacesGeocoderURL.GetString())
	if err != nil || base.Host == "" {
		// The raw value may contain credentials, keep it out of the error.
		return nil, nil, errInvalidURL
	}

	switch config.PlacesGeocoderType.GetString() {
	case "nominatim":
		return nominatim{}, base, nil
	case "photon":
		return photon{}, base, nil
	}
	return nil, nil, errUnknownType
}

func (s *searcher) fetch(ctx context.Context, query string) ([]Result, error) {
	geocoder, base, err := configuredProvider()
	if err != nil {
		return nil, err
	}

	if geocoder.limited() {
		var cached []Result
		var exists bool
		// Someone else may get the same answer while this search waits.
		err := s.limiter.wait(ctx, func() bool {
			cached, exists = cachedResults(query)
			return exists
		})
		if err != nil || exists {
			return cached, err
		}
	}

	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, geocoder.searchURL(base, query).String(), nil)
	if err != nil {
		return nil, errInvalidURL
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)
	if user := req.URL.User; user != nil {
		password, _ := user.Password()
		req.SetBasicAuth(user.Username(), password)
	}

	resp, err := s.transport.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusTooManyRequests:
		return nil, fmt.Errorf("%w %d: %w", errStatus, resp.StatusCode, &ErrGeocoderRateLimited{})
	default:
		return nil, fmt.Errorf("%w %d", errStatus, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseSize))
	if err != nil {
		return nil, err
	}
	found, err := geocoder.parse(body)
	if err != nil {
		// The decoder's error can quote parts of the response.
		return nil, errInvalidAnswer
	}
	results := clean(found)
	if err := keyvalue.PutWithTTL(cacheKey(query), results, cacheTTL); err != nil {
		log.Errorf("Could not cache an address search: %s", err)
	}
	return slices.Clone(results), nil
}
