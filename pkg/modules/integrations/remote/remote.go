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

// Package remote reads from the external services integrations import from.
package remote

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/migration"
	"code.vikunja.io/api/pkg/version"

	"code.dny.dev/ssrf"
)

const maxResponseSize = 50 << 20

var segmentPattern = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

// GetJSON sends the request, which already has to contain the credential, and decodes the answer into the result.
// The client needs the SSRF guard if users choose the server.
func GetJSON(client *http.Client, req *http.Request, result any) (http.Header, error) {
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)

	resp, err := client.Do(req) //nolint:gosec // the providers choose a client which fits their urls
	if errors.Is(err, ssrf.ErrProhibitedIP) {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorHostNotAllowed,
			Err:  err,
		}
	}
	if err != nil {
		return nil, Unavailable(err)
	}
	defer resp.Body.Close()
	body := json.NewDecoder(io.LimitReader(resp.Body, maxResponseSize))
	if resp.StatusCode != http.StatusOK {
		return nil, responseError(resp, body)
	}
	if err := body.Decode(result); err != nil {
		return nil, Unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	return resp.Header, nil
}

// SameHostClient returns a copy of the client which refuses redirects to other hosts than the one of the url.
func SameHostClient(client *http.Client, origin *url.URL) *http.Client {
	sameHost := *client
	sameHost.CheckRedirect = migration.RedirectPolicy(origin)
	return &sameHost
}

// SplitURL returns the scheme and host of a url entered by a user, and the segments of its path. Without a scheme
// it is https.
func SplitURL(value string) (server string, path []string, err error) {
	value = strings.TrimSpace(value)
	if !strings.Contains(value, "://") {
		value = "https://" + value
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return "", nil, err
	}
	if parsed.Host == "" || parsed.Scheme != "https" && parsed.Scheme != "http" {
		return "", nil, errors.New("not an http url")
	}
	return parsed.Scheme + "://" + strings.ToLower(parsed.Host), strings.Split(strings.Trim(parsed.Path, "/"), "/"), nil
}

// ArePlainSegments checks that the segments of a path can be put into another url as they are.
func ArePlainSegments(segments []string) bool {
	for _, segment := range segments {
		if !segmentPattern.MatchString(segment) || segment == "." || segment == ".." {
			return false
		}
	}
	return true
}

// Unavailable is the error for everything the user can't fix in the settings.
func Unavailable(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
}

func responseError(resp *http.Response, body *json.Decoder) error {
	message := struct {
		Message string `json:"message"`
	}{}
	// Only for the log. Proxies in front of the service don't answer with JSON.
	if err := body.Decode(&message); err != nil {
		message.Message = "no message"
	}
	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  errors.New("the service answered with status " + strconv.Itoa(resp.StatusCode) + ": " + message.Message),
	}

	limited := resp.Header.Get("Retry-After") != "" || resp.Header.Get("X-RateLimit-Remaining") == "0"
	switch {
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode == http.StatusForbidden && limited:
		fetchErr.Code = models.IntegrationErrorRateLimited
		fetchErr.RetryAt = retryAt(resp.Header)
	case resp.StatusCode == http.StatusUnauthorized:
		fetchErr.Code = models.IntegrationErrorAuth
	case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		// 403 also means a token is still waiting for approval by the organization, so it is worth to keep trying.
		fetchErr.Code = models.IntegrationErrorNotFound
	case resp.StatusCode == http.StatusUnprocessableEntity:
		fetchErr.Code = models.IntegrationErrorConfig
	}
	return fetchErr
}

func retryAt(header http.Header) time.Time {
	if seconds, err := strconv.ParseInt(header.Get("Retry-After"), 10, 64); err == nil {
		return time.Now().Add(time.Duration(seconds) * time.Second)
	}
	if reset, err := strconv.ParseInt(header.Get("X-RateLimit-Reset"), 10, 64); err == nil {
		return time.Unix(reset, 0)
	}
	return time.Time{}
}
