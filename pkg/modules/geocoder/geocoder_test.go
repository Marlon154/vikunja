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

package geocoder

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/modules/keyvalue"
	"code.vikunja.io/api/pkg/version"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	nominatimAnswer = `[
		{"place_id": 1, "display_name": "Marktstraße 5, 10115 Berlin, Deutschland", "lat": "52.5321", "lon": "13.3849"},
		{"place_id": 2, "display_name": "Marktstraße, Hamburg, Deutschland", "lat": "53.5577", "lon": "9.9682"}
	]`
	photonAnswer = `{"type": "FeatureCollection", "features": [
		{
			"type": "Feature",
			"geometry": {"type": "Point", "coordinates": [13.3849, 52.5321]},
			"properties": {
				"osm_id": 1,
				"name": "Bäckerei",
				"street": "Marktstraße",
				"housenumber": "5",
				"postcode": "10115",
				"city": "Berlin",
				"state": "Berlin",
				"country": "Deutschland"
			}
		},
		{
			"type": "Feature",
			"geometry": {"type": "Point", "coordinates": [9.9682, 53.5577]},
			"properties": {"name": "Hamburg", "state": "Hamburg", "country": "Deutschland"}
		}
	]}`
)

func TestMain(m *testing.M) {
	log.InitLogger()
	config.InitDefaultConfig()
	os.Exit(m.Run())
}

func configure(t *testing.T, geocoder string, address string) {
	t.Helper()

	keyvalue.InitStorage()
	config.PlacesGeocoderType.Set(geocoder)
	config.PlacesGeocoderURL.Set(address)
	t.Cleanup(func() {
		config.PlacesGeocoderType.Set("nominatim")
		config.PlacesGeocoderURL.Set("")
	})
}

func newTestSearcher() *searcher {
	return &searcher{
		transport: http.DefaultTransport,
		timeout:   5 * time.Second,
		limiter:   newLimiter(time.Millisecond, 5*time.Second),
	}
}

// serve starts a geocoder of the given type and returns the number of requests it got.
func serve(t *testing.T, geocoder string, handler http.HandlerFunc) *atomic.Int64 {
	t.Helper()

	requests := &atomic.Int64{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	configure(t, geocoder, server.URL)
	return requests
}

func answer(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
}

func captureLog(t *testing.T) func() string {
	t.Helper()

	dir := t.TempDir()
	log.ConfigureStandardLogger(true, "file", dir, "DEBUG", "text")
	t.Cleanup(log.InitLogger)
	return func() string {
		content, err := os.ReadFile(filepath.Join(dir, "standard.log"))
		require.NoError(t, err)
		return string(content)
	}
}

func assertHTTPError(t *testing.T, err error, status int, code int) {
	t.Helper()

	var httpErr web.HTTPErrorProcessor
	require.ErrorAs(t, err, &httpErr)
	assert.Equal(t, status, httpErr.HTTPError().HTTPCode)
	assert.Equal(t, code, httpErr.HTTPError().Code)
}

func TestEnabled(t *testing.T) {
	assert.False(t, Enabled())

	configure(t, "photon", "https://photon.example.com")
	assert.True(t, Enabled())
}

func TestSearch(t *testing.T) {
	tests := []struct {
		geocoder string
		answer   string
		path     string
		params   map[string][]string
		expected []Result
	}{
		{
			geocoder: "nominatim",
			answer:   nominatimAnswer,
			path:     "/search",
			params: map[string][]string{
				"q":      {"Marktstraße 5 & Co"},
				"format": {"jsonv2"},
				"limit":  {"5"},
			},
			expected: []Result{
				{
					Address:   "Marktstraße 5, 10115 Berlin, Deutschland",
					Latitude:  52.5321,
					Longitude: 13.3849,
				},
				{
					Address:   "Marktstraße, Hamburg, Deutschland",
					Latitude:  53.5577,
					Longitude: 9.9682,
				},
			},
		},
		{
			geocoder: "photon",
			answer:   photonAnswer,
			path:     "/api",
			params: map[string][]string{
				"q":     {"Marktstraße 5 & Co"},
				"limit": {"5"},
			},
			expected: []Result{
				{
					Address:   "Bäckerei, Marktstraße 5, 10115 Berlin, Berlin, Deutschland",
					Latitude:  52.5321,
					Longitude: 13.3849,
				},
				{
					Address:   "Hamburg, Deutschland",
					Latitude:  53.5577,
					Longitude: 9.9682,
				},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.geocoder, func(t *testing.T) {
			serve(t, tt.geocoder, func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, tt.path, r.URL.Path)
				assert.Equal(t, tt.params, map[string][]string(r.URL.Query()))
				assert.Equal(t, "Vikunja/"+version.Version, r.Header.Get("User-Agent"))
				answer(http.StatusOK, tt.answer)(w, r)
			})

			results, err := newTestSearcher().search(t.Context(), "  Marktstraße   5 & Co ")
			require.NoError(t, err)
			assert.Equal(t, tt.expected, results)
		})
	}
}

func TestSearchKeepsConfiguredURL(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/geo/search", r.URL.Path)
		assert.Equal(t, "secret", r.URL.Query().Get("key"))
		assert.Equal(t, "Berlin", r.URL.Query().Get("q"))
		user, password, _ := r.BasicAuth()
		assert.Equal(t, "admin:pass", user+":"+password)
		answer(http.StatusOK, `[]`)(w, r)
	}))
	defer server.Close()
	configure(t, "nominatim", strings.Replace(server.URL, "http://", "http://admin:pass@", 1)+"/geo/?key=secret")

	results, err := newTestSearcher().search(t.Context(), "Berlin")
	require.NoError(t, err)
	assert.NotNil(t, results)
	assert.Empty(t, results)
}

func TestSearchDropsUnusableResults(t *testing.T) {
	t.Run("nominatim", func(t *testing.T) {
		serve(t, "nominatim", answer(http.StatusOK, `[
			{"display_name": "no number", "lat": "north", "lon": "1"},
			{"display_name": "empty", "lat": "1", "lon": ""},
			{"display_name": "not a number", "lat": "NaN", "lon": "1"},
			{"display_name": "infinite", "lat": "1", "lon": "Inf"},
			{"display_name": "too far north", "lat": "90.1", "lon": "1"},
			{"display_name": "too far west", "lat": "1", "lon": "-180.1"},
			{"display_name": "", "lat": "1", "lon": "1"},
			{"display_name": "south pole", "lat": "-90", "lon": "180"},
			{"display_name": "null island", "lat": "0", "lon": "0"}
		]`))

		results, err := newTestSearcher().search(t.Context(), "somewhere")
		require.NoError(t, err)
		assert.Equal(t, []Result{
			{
				Address:   "south pole",
				Latitude:  -90,
				Longitude: 180,
			},
			{
				Address:   "null island",
				Latitude:  0,
				Longitude: 0,
			},
		}, results)
	})
	t.Run("photon", func(t *testing.T) {
		serve(t, "photon", answer(http.StatusOK, `{"features": [
			{"geometry": {"coordinates": []}, "properties": {"name": "empty"}},
			{"geometry": {"coordinates": [1]}, "properties": {"name": "only one"}},
			{"properties": {"name": "no geometry"}},
			{"geometry": {"coordinates": [1, 91]}, "properties": {"name": "too far north"}},
			{"geometry": {"coordinates": [1, 2]}, "properties": {}},
			{"geometry": {"coordinates": [100, 2]}, "properties": {"name": "good"}}
		]}`))

		results, err := newTestSearcher().search(t.Context(), "somewhere")
		require.NoError(t, err)
		assert.Equal(t, []Result{
			{
				Address:   "good",
				Latitude:  2,
				Longitude: 100,
			},
		}, results)
	})
}

func TestSearchLimitsResults(t *testing.T) {
	place := `{"display_name": "` + strings.Repeat("ä", 600) + `", "lat": "1", "lon": "2"}`
	serve(t, "nominatim", answer(http.StatusOK, "["+strings.Repeat(place+",", 7)+place+"]"))

	results, err := newTestSearcher().search(t.Context(), "somewhere")
	require.NoError(t, err)
	require.Len(t, results, 5)
	assert.Equal(t, strings.Repeat("ä", 500), results[0].Address)
}

func TestSearchFailures(t *testing.T) {
	const query = "Geheimstraße 7"
	redirectTarget := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("followed a redirect")
	}))
	defer redirectTarget.Close()

	tests := []struct {
		name    string
		handler http.HandlerFunc
		status  int
		code    int
		logged  string
	}{
		{
			name:    "bad json",
			handler: answer(http.StatusOK, `<html>`+query),
			status:  http.StatusBadGateway,
			code:    21004,
			logged:  "could not read the answer",
		},
		{
			name:    "wrong json",
			handler: answer(http.StatusOK, `"`+query+`"`),
			status:  http.StatusBadGateway,
			code:    21004,
			logged:  "could not read the answer",
		},
		{
			name:    "too large",
			handler: answer(http.StatusOK, strings.Repeat(" ", maxResponseSize)+`[]`),
			status:  http.StatusBadGateway,
			code:    21004,
			logged:  "could not read the answer",
		},
		{
			name:    "upstream 500",
			handler: answer(http.StatusInternalServerError, query),
			status:  http.StatusBadGateway,
			code:    21004,
			logged:  "status 500",
		},
		{
			name:    "upstream 429",
			handler: answer(http.StatusTooManyRequests, query),
			status:  http.StatusTooManyRequests,
			code:    21005,
			logged:  "status 429",
		},
		{
			name: "redirect",
			handler: func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Location", redirectTarget.URL+"/?"+r.URL.RawQuery)
				w.WriteHeader(http.StatusFound)
			},
			status: http.StatusBadGateway,
			code:   21004,
			logged: "status 302",
		},
		{
			name: "connection closed",
			handler: func(http.ResponseWriter, *http.Request) {
				panic(http.ErrAbortHandler)
			},
			status: http.StatusBadGateway,
			code:   21004,
			logged: "EOF",
		},
		{
			name: "timeout",
			handler: func(_ http.ResponseWriter, r *http.Request) {
				<-r.Context().Done()
			},
			status: http.StatusBadGateway,
			code:   21004,
			logged: "deadline exceeded",
		},
	}

	for _, geocoder := range []string{"nominatim", "photon"} {
		for _, tt := range tests {
			t.Run(geocoder+" "+tt.name, func(t *testing.T) {
				requests := serve(t, geocoder, tt.handler)
				logged := captureLog(t)
				s := newTestSearcher()
				s.timeout = 200 * time.Millisecond

				_, err := s.search(t.Context(), query)
				assertHTTPError(t, err, tt.status, tt.code)
				assert.Contains(t, logged(), tt.logged)
				assert.NotContains(t, logged(), "Geheim")
				assert.NotContains(t, err.Error(), "Geheim")

				before := requests.Load()
				_, err = s.search(t.Context(), query)
				require.Error(t, err)
				assert.Greater(t, requests.Load(), before, "a failure must not be cached")
			})
		}
	}
}

func TestSearchInvalidConfig(t *testing.T) {
	tests := []struct {
		name     string
		geocoder string
		address  string
		expected error
	}{
		{
			name:     "type",
			geocoder: "google",
			address:  "https://geocoder.example.com",
			expected: errUnknownType,
		},
		{
			name:     "url",
			geocoder: "photon",
			address:  "https://admin:pa ss@geocoder.example.com",
			expected: errInvalidURL,
		},
		{
			name:     "no host",
			geocoder: "photon",
			address:  "geocoder",
			expected: errInvalidURL,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			configure(t, tt.geocoder, tt.address)
			logged := captureLog(t)

			_, err := newTestSearcher().search(t.Context(), "Berlin")
			require.ErrorIs(t, err, tt.expected)
			assertHTTPError(t, err, http.StatusBadGateway, 21004)
			assert.NotContains(t, logged(), "admin")
		})
	}
}

func TestSearchBlankQuery(t *testing.T) {
	requests := serve(t, "photon", answer(http.StatusOK, photonAnswer))

	results, err := newTestSearcher().search(t.Context(), " \t ")
	require.NoError(t, err)
	assert.NotNil(t, results)
	assert.Empty(t, results)
	assert.Zero(t, requests.Load())
}

func TestSearchCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	serve(t, "photon", func(_ http.ResponseWriter, r *http.Request) {
		cancel()
		<-r.Context().Done()
	})
	logged := captureLog(t)

	_, err := newTestSearcher().search(ctx, "Berlin")
	require.ErrorIs(t, err, context.Canceled)
	assert.Empty(t, logged())
}

func TestSearchCache(t *testing.T) {
	t.Run("identical searches make one request", func(t *testing.T) {
		requests := serve(t, "photon", answer(http.StatusOK, photonAnswer))
		s := newTestSearcher()

		first, err := s.search(t.Context(), "Marktstraße 5")
		require.NoError(t, err)
		first[0].Address = "changed by the caller"
		second, err := s.search(t.Context(), " marktstraße  5 ")
		require.NoError(t, err)
		second[0].Address = "changed by the caller"
		third, err := s.search(t.Context(), "MARKTSTRASSE 5")
		require.NoError(t, err)
		fourth, err := s.search(t.Context(), "Marktstraße 5")
		require.NoError(t, err)

		assert.Equal(t, "Bäckerei, Marktstraße 5, 10115 Berlin, Berlin, Deutschland", fourth[0].Address)
		assert.Equal(t, third, fourth)
		assert.EqualValues(t, 2, requests.Load(), "only the search with other letters asks again")
	})
	t.Run("no result is cached as well", func(t *testing.T) {
		requests := serve(t, "nominatim", answer(http.StatusOK, `[]`))
		s := newTestSearcher()

		for range 2 {
			results, err := s.search(t.Context(), "nowhere")
			require.NoError(t, err)
			assert.NotNil(t, results)
			assert.Empty(t, results)
		}
		assert.EqualValues(t, 1, requests.Load())
	})
	t.Run("another geocoder does not get the old results", func(t *testing.T) {
		requests := serve(t, "photon", answer(http.StatusOK, `[]`))
		s := newTestSearcher()

		_, err := s.search(t.Context(), "Berlin")
		require.Error(t, err)
		config.PlacesGeocoderType.Set("nominatim")
		_, err = s.search(t.Context(), "Berlin")
		require.NoError(t, err)
		config.PlacesGeocoderType.Set("photon")
		_, err = s.search(t.Context(), "Berlin")
		require.Error(t, err)
		assert.EqualValues(t, 3, requests.Load())
	})
	t.Run("the keys do not contain the search", func(t *testing.T) {
		serve(t, "photon", answer(http.StatusOK, photonAnswer))

		_, err := newTestSearcher().search(t.Context(), "Berlin")
		require.NoError(t, err)
		keys, err := keyvalue.ListKeys("")
		require.NoError(t, err)
		require.Len(t, keys, 1)
		assert.NotContains(t, strings.ToLower(keys[0]), "berlin")
	})
}

// recorder answers without a network, because only then the fake clock of synctest moves on.
type recorder struct {
	answer string
	mutex  sync.Mutex
	times  []time.Time
}

func (r *recorder) RoundTrip(*http.Request) (*http.Response, error) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.times = append(r.times, time.Now())
	return &http.Response{
		StatusCode: http.StatusOK,
		Body:       io.NopCloser(strings.NewReader(r.answer)),
	}, nil
}

func TestSearchCacheExpires(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		configure(t, "nominatim", "https://nominatim.example.com")
		upstream := &recorder{answer: `[]`}
		s := &searcher{
			transport: upstream,
			timeout:   requestTimeout,
			limiter:   newLimiter(requestInterval, maxWait),
		}

		_, err := s.search(t.Context(), "Berlin")
		require.NoError(t, err)
		time.Sleep(24*time.Hour - time.Second)
		_, err = s.search(t.Context(), "Berlin")
		require.NoError(t, err)
		assert.Len(t, upstream.times, 1)

		time.Sleep(time.Second)
		_, err = s.search(t.Context(), "Berlin")
		require.NoError(t, err)
		assert.Len(t, upstream.times, 2)
	})
}

func TestSearchRateLimit(t *testing.T) {
	// Two searchers stand for two Vikunja processes sharing the keyvalue store.
	searchConcurrently := func(t *testing.T, upstream *recorder, count int) (limited int) {
		t.Helper()

		searchers := []*searcher{}
		for range 2 {
			searchers = append(searchers, &searcher{
				transport: upstream,
				timeout:   requestTimeout,
				limiter:   newLimiter(requestInterval, 3500*time.Millisecond),
			})
		}

		errs := make([]error, count)
		var wg sync.WaitGroup
		for i := range count {
			wg.Go(func() {
				_, errs[i] = searchers[i%2].search(t.Context(), "query "+strconv.Itoa(i))
			})
		}
		wg.Wait()

		for _, err := range errs {
			if err != nil {
				assertHTTPError(t, err, http.StatusTooManyRequests, 21005)
				limited++
			}
		}
		return limited
	}

	t.Run("nominatim gets one request per second", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			configure(t, "nominatim", "https://nominatim.example.com")
			upstream := &recorder{answer: `[]`}

			limited := searchConcurrently(t, upstream, 10)

			assert.Equal(t, 6, limited, "whoever would wait too long is turned away")
			require.Len(t, upstream.times, 4)
			for i := 1; i < len(upstream.times); i++ {
				assert.GreaterOrEqual(t, upstream.times[i].Sub(upstream.times[i-1]), time.Second)
			}
		})
	})
	t.Run("photon is not limited", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			configure(t, "photon", "https://photon.example.com")
			upstream := &recorder{answer: `{}`}
			started := time.Now()

			assert.Zero(t, searchConcurrently(t, upstream, 10))
			assert.Len(t, upstream.times, 10)
			assert.Equal(t, started, time.Now())
		})
	})
	t.Run("a cancelled search gives up its turn", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			configure(t, "nominatim", "https://nominatim.example.com")
			l := newLimiter(requestInterval, maxWait)
			never := func() bool { return false }
			require.NoError(t, l.wait(t.Context(), never))

			ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
			defer cancel()
			require.ErrorIs(t, l.wait(ctx, never), context.DeadlineExceeded)
			require.NoError(t, l.wait(t.Context(), never))
		})
	})
}

func TestSearchConcurrentIdentical(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		configure(t, "nominatim", "https://nominatim.example.com")
		upstream := &recorder{answer: nominatimAnswer}
		s := &searcher{
			transport: upstream,
			timeout:   requestTimeout,
			limiter:   newLimiter(requestInterval, maxWait),
		}
		started := time.Now()

		errs := make([]error, 8)
		var wg sync.WaitGroup
		for i := range errs {
			wg.Go(func() {
				var results []Result
				results, errs[i] = s.search(t.Context(), "Berlin")
				assert.Len(t, results, 2)
			})
		}
		wg.Wait()
		for _, err := range errs {
			require.NoError(t, err)
		}

		assert.Len(t, upstream.times, 1)
		assert.Less(t, time.Since(started), time.Second, "nobody waits for a slot they don't need")

		_, err := s.search(t.Context(), "Hamburg")
		require.NoError(t, err)
		require.Len(t, upstream.times, 2)
		assert.Equal(t, time.Second, upstream.times[1].Sub(upstream.times[0]), "the cached searches took no slot")
	})
}
