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

package mealie

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	testListID = "3ebf75ae-9e4c-4dd9-991e-44361488978d"
	testList   = `{"id":"` + testListID + `","name":"Groceries","listItems":[]}`
)

// serve answers every request with the body and returns the url of a list on this server.
func serve(t *testing.T, status int, body string, path string) (provider *Provider, list string, requests *[]*http.Request) {
	t.Helper()
	requests = &[]*http.Request{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*requests = append(*requests, r)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	return &Provider{client: server.Client()}, server.URL + path + "/shopping-lists/" + testListID, requests
}

func fetch(provider *Provider, list string) (*models.IntegrationFetchResult, error) {
	return provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
		Config:     map[string]any{"shopping_list": list},
		Credential: " token\n",
	})
}

func fetchError(t *testing.T, provider *Provider, list string) *models.IntegrationFetchError {
	t.Helper()
	_, err := fetch(provider, list)
	var fetchErr *models.IntegrationFetchError
	require.ErrorAs(t, err, &fetchErr)
	return fetchErr
}

func TestProvider_Fetch(t *testing.T) {
	t.Run("request", func(t *testing.T) {
		provider, list, requests := serve(t, http.StatusOK, testList, "/recipes")

		_, err := fetch(provider, list)
		require.NoError(t, err)

		require.Len(t, *requests, 1)
		request := (*requests)[0]
		assert.Equal(t, http.MethodGet, request.Method)
		assert.Equal(t, "/recipes/api/households/shopping/lists/"+testListID, request.URL.Path)
		assert.Equal(t, "Bearer token", request.Header.Get("Authorization"))
	})
	t.Run("items become tasks", func(t *testing.T) {
		provider, list, _ := serve(t, http.StatusOK, `{
			"id": "`+testListID+`",
			"name": "Week [1]",
			"listItems": [
				{"id": "milk", "display": "2 l milk", "note": "", "quantity": 2, "checked": false},
				{"id": "empty", "display": " ", "checked": false},
				{"id": "bread", "display": "Bread", "note": "Bread", "quantity": 0, "checked": true}
			]
		}`, "")

		result, err := fetch(provider, list)
		require.NoError(t, err)

		assert.True(t, result.Complete)
		assert.False(t, result.HasMore)
		description := `[Week \[1\]](` + list + `)`
		assert.Equal(t, []*models.ExternalTask{
			{
				ID:          "milk",
				URL:         list,
				Title:       "2 l milk",
				Description: description,
			},
			{
				ID:          "bread",
				URL:         list,
				Title:       "Bread",
				Description: description,
				Done:        true,
			},
		}, result.Tasks)
	})
	t.Run("list without a name", func(t *testing.T) {
		provider, list, _ := serve(t, http.StatusOK, `{
			"id": "`+testListID+`",
			"name": null,
			"listItems": [{"id": "milk", "display": "Milk"}]
		}`, "")

		result, err := fetch(provider, list)
		require.NoError(t, err)

		require.Len(t, result.Tasks, 1)
		assert.Equal(t, "[Mealie]("+list+")", result.Tasks[0].Description)
	})
	t.Run("empty list", func(t *testing.T) {
		provider, list, _ := serve(t, http.StatusOK, testList, "")

		result, err := fetch(provider, list)
		require.NoError(t, err)

		assert.Empty(t, result.Tasks)
		assert.True(t, result.Complete)
	})
}

func TestProvider_FetchErrors(t *testing.T) {
	tooMany := shoppingList{ID: testListID}
	for i := range maxItems + 1 {
		tooMany.Items = append(tooMany.Items, item{
			ID:      strconv.Itoa(i),
			Display: "Milk",
		})
	}
	tooManyJSON, err := json.Marshal(tooMany)
	require.NoError(t, err)

	for _, tt := range []struct {
		name   string
		status int
		body   string
		code   models.IntegrationSyncError
	}{
		{
			name:   "bad token",
			status: http.StatusUnauthorized,
			body:   `{"detail":"Could not validate credentials"}`,
			code:   models.IntegrationErrorAuth,
		},
		{
			name:   "unknown list",
			status: http.StatusNotFound,
			body:   `{"detail":{"message":"Not found.","error":true,"exception":null}}`,
			code:   models.IntegrationErrorNotFound,
		},
		{
			name:   "too many items",
			status: http.StatusOK,
			body:   string(tooManyJSON),
			code:   models.IntegrationErrorConfig,
		},
		{
			name:   "not Mealie",
			status: http.StatusOK,
			body:   `<html>Login</html>`,
			code:   models.IntegrationErrorUnavailable,
		},
		// These must not count as an empty list, because that completes all tasks.
		{
			name:   "other JSON",
			status: http.StatusOK,
			body:   `{}`,
			code:   models.IntegrationErrorUnavailable,
		},
		{
			name:   "another list",
			status: http.StatusOK,
			body:   `{"id":"00000000-0000-4000-8000-000000000000","listItems":[]}`,
			code:   models.IntegrationErrorUnavailable,
		},
		{
			name:   "list without items",
			status: http.StatusOK,
			body:   `{"id":"` + testListID + `","name":"Groceries"}`,
			code:   models.IntegrationErrorUnavailable,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			provider, list, _ := serve(t, tt.status, tt.body, "")

			assert.Equal(t, tt.code, fetchError(t, provider, list).Code)
		})
	}

	t.Run("redirect to another host", func(t *testing.T) {
		_, _, requests := serve(t, http.StatusOK, testList, "")
		other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			*requests = append(*requests, r)
		}))
		defer other.Close()
		server := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusTemporaryRedirect))
		defer server.Close()

		fetchErr := fetchError(t, &Provider{client: server.Client()}, server.URL+"/shopping-lists/"+testListID)

		assert.Equal(t, models.IntegrationErrorUnavailable, fetchErr.Code)
		assert.Empty(t, *requests)
	})
	t.Run("private address", func(t *testing.T) {
		_, list, _ := serve(t, http.StatusOK, testList, "")

		assert.Equal(t, models.IntegrationErrorHostNotAllowed, fetchError(t, NewProvider(), list).Code)

		config.OutgoingRequestsAllowNonRoutableIPs.Set(true)
		defer config.OutgoingRequestsAllowNonRoutableIPs.Set(false)
		_, err := fetch(NewProvider(), list)
		require.NoError(t, err)
	})
}

func TestProvider_ValidateConfig(t *testing.T) {
	provider := NewProvider()

	for value, expected := range map[string]string{
		" https://Mealie.example.com/shopping-lists/" + testListID + "/ ":                "https://mealie.example.com/shopping-lists/" + testListID,
		"mealie.example.com/shopping-lists/" + testListID:                                "https://mealie.example.com/shopping-lists/" + testListID,
		"http://mealie:9000/shopping-lists/" + testListID + "?edit=true#top":             "http://mealie:9000/shopping-lists/" + testListID,
		"https://user:secret@mealie.example.com/shopping-lists/" + testListID:            "https://mealie.example.com/shopping-lists/" + testListID,
		"https://example.com/apps/mealie/shopping-lists/" + testListID:                   "https://example.com/apps/mealie/shopping-lists/" + testListID,
		"https://mealie.example.com/shopping-lists/3EBF75AE-9E4C-4DD9-991E-44361488978D": "https://mealie.example.com/shopping-lists/" + testListID,
	} {
		t.Run(value, func(t *testing.T) {
			cfg := map[string]any{"shopping_list": value}
			require.NoError(t, provider.ValidateConfig(cfg, true))
			assert.Equal(t, map[string]any{"shopping_list": expected}, cfg)
		})
	}

	for name, cfg := range map[string]map[string]any{
		"no list":        {},
		"no host":        {"shopping_list": "/shopping-lists/" + testListID},
		"only an id":     {"shopping_list": testListID},
		"all lists":      {"shopping_list": "https://mealie.example.com/shopping-lists"},
		"another page":   {"shopping_list": "https://mealie.example.com/g/home/r/" + testListID},
		"not an id":      {"shopping_list": "https://mealie.example.com/shopping-lists/groceries"},
		"other scheme":   {"shopping_list": "ftp://mealie.example.com/shopping-lists/" + testListID},
		"path traversal": {"shopping_list": "https://mealie.example.com/%2E%2E/shopping-lists/" + testListID},
		"encoded query":  {"shopping_list": "https://mealie.example.com/a%3Fb=/shopping-lists/" + testListID},
		"unknown setting": {
			"shopping_list": "https://mealie.example.com/shopping-lists/" + testListID,
			"token":         "secret",
		},
	} {
		t.Run(name, func(t *testing.T) {
			var validationErr models.ValidationHTTPError
			require.ErrorAs(t, provider.ValidateConfig(cfg, true), &validationErr)
		})
	}

	t.Run("no token", func(t *testing.T) {
		var validationErr models.ValidationHTTPError
		cfg := map[string]any{"shopping_list": "https://mealie.example.com/shopping-lists/" + testListID}
		require.ErrorAs(t, provider.ValidateConfig(cfg, false), &validationErr)
		assert.Equal(t, []string{"credential"}, validationErr.InvalidFields)
	})
}
