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

package outlook

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestMain(m *testing.M) {
	log.InitLogger()
	m.Run()
}

// fakeMicrosoft answers like the token endpoint and the calendar view of Microsoft Graph.
type fakeMicrosoft struct {
	provider *Provider
	url      string
	events   []map[string]any
	// Events after the imported period, nil makes the request fail.
	later      []map[string]any
	openEvents []string
	// The only access token the calendar accepts.
	validToken    string
	tokenRequests []url.Values
	graphRequests []*http.Request
	// Replace the normal answers if set.
	tokenAnswer func(w http.ResponseWriter)
	graphAnswer func(w http.ResponseWriter)
}

func newFakeMicrosoft(t *testing.T) *fakeMicrosoft {
	t.Helper()
	fake := &fakeMicrosoft{
		validToken: "access-0",
		events:     []map[string]any{},
	}
	server := httptest.NewServer(fake)
	oldLogin, oldGraph := loginURL, graphURL
	loginURL, graphURL = server.URL+"/login", server.URL+"/graph"
	config.IntegrationsOutlookTenantID.Set("tenant")
	config.IntegrationsOutlookClientID.Set("client")
	config.IntegrationsOutlookClientSecret.Set("app-secret")
	config.ServicePublicURL.Set("https://vikunja.example.com/")
	t.Cleanup(func() {
		server.Close()
		loginURL, graphURL = oldLogin, oldGraph
		config.IntegrationsOutlookTenantID.Set("")
		config.IntegrationsOutlookClientID.Set("")
		config.IntegrationsOutlookClientSecret.Set("")
		config.ServicePublicURL.Set("")
	})
	fake.provider = &Provider{client: server.Client()}
	fake.url = server.URL
	return fake
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		panic(err)
	}
}

func (f *fakeMicrosoft) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/login/tenant/oauth2/v2.0/token":
		if err := r.ParseForm(); err != nil {
			panic(err)
		}
		f.tokenRequests = append(f.tokenRequests, r.PostForm)
		if f.tokenAnswer != nil {
			f.tokenAnswer(w)
			return
		}
		number := strconv.Itoa(len(f.tokenRequests))
		f.validToken = "access-" + number
		writeJSON(w, http.StatusOK, map[string]any{
			"token_type":    "Bearer",
			"access_token":  f.validToken,
			"refresh_token": "refresh-" + number,
			"expires_in":    3600,
		})
	case "/graph/me/calendarView":
		f.graphRequests = append(f.graphRequests, r)
		if f.graphAnswer != nil {
			f.graphAnswer(w)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+f.validToken {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error": map[string]any{"code": "InvalidAuthenticationToken"},
			})
			return
		}
		events := f.events
		if start, err := time.Parse(time.RFC3339, r.URL.Query().Get("startDateTime")); err == nil && start.After(time.Now().Add(time.Hour)) {
			events = f.later
		}
		if events == nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{})
			return
		}
		skip, _ := strconv.Atoi(r.URL.Query().Get("$skip"))
		end := min(skip+pageSize, len(events))
		answer := map[string]any{"value": events[skip:end]}
		if end < len(events) {
			answer["@odata.nextLink"] = f.url + "/graph/me/calendarView?$skip=" + strconv.Itoa(end)
		}
		writeJSON(w, http.StatusOK, answer)
	default:
		http.NotFound(w, r)
	}
}

func testEvent(id string, changes map[string]any) map[string]any {
	e := map[string]any{
		"id":      id,
		"subject": "Event " + id,
		"start": map[string]any{
			"dateTime": "2026-03-02T09:30:00.0000000",
			"timeZone": "UTC",
		},
		"end": map[string]any{
			"dateTime": "2026-03-02T10:00:00.0000000",
			"timeZone": "UTC",
		},
		"isAllDay":       false,
		"isCancelled":    false,
		"sensitivity":    "normal",
		"webLink":        "https://outlook.office365.com/owa/?itemid=" + id,
		"location":       map[string]any{"displayName": ""},
		"responseStatus": map[string]any{"response": "accepted"},
		"seriesMasterId": nil,
		"originalStart":  nil,
	}
	for key, value := range changes {
		e[key] = value
	}
	return e
}

func testCredential(t *testing.T, expiry time.Time) string {
	t.Helper()
	credential, err := encodeToken(&oauth2.Token{
		AccessToken:  "access-0",
		RefreshToken: "refresh-0",
		Expiry:       expiry,
	})
	require.NoError(t, err)
	return credential
}

type fetchOutcome struct {
	result *models.IntegrationFetchResult
	saved  []string
	err    error
}

func (f *fakeMicrosoft) fetch(t *testing.T, credential string, cfg map[string]any) *fetchOutcome {
	t.Helper()
	return f.fetchAfter(t, credential, cfg, "")
}

func (f *fakeMicrosoft) fetchAfter(t *testing.T, credential string, cfg map[string]any, cursor string) *fetchOutcome {
	t.Helper()
	berlin, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	outcome := &fetchOutcome{}
	outcome.result, outcome.err = f.provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
		Config:     cfg,
		Credential: credential,
		Cursor:     cursor,
		Location:   berlin,
		SaveCredential: func(credential string) error {
			outcome.saved = append(outcome.saved, credential)
			return nil
		},
		OpenEvents: func() ([]string, error) { return f.openEvents, nil },
	})
	return outcome
}

func requireFetchError(t *testing.T, err error, code models.IntegrationSyncError) (retryAt time.Time) {
	t.Helper()
	var fetchErr *models.IntegrationFetchError
	require.ErrorAs(t, err, &fetchErr)
	assert.Equal(t, code, fetchErr.Code)
	assert.NotContains(t, err.Error(), "access-")
	assert.NotContains(t, err.Error(), "refresh-")
	assert.NotContains(t, err.Error(), "app-secret")
	return fetchErr.RetryAt
}

func TestProvider_SignIn(t *testing.T) {
	t.Run("url", func(t *testing.T) {
		fake := newFakeMicrosoft(t)

		authURL, err := url.Parse(fake.provider.AuthURL("the-state", "the-verifier"))

		require.NoError(t, err)
		assert.Equal(t, "/login/tenant/oauth2/v2.0/authorize", authURL.Path)
		query := authURL.Query()
		assert.Equal(t, "client", query.Get("client_id"))
		assert.Equal(t, "the-state", query.Get("state"))
		assert.Equal(t, "https://vikunja.example.com/integrations/outlook/callback", query.Get("redirect_uri"))
		assert.Equal(t, "offline_access Calendars.ReadBasic", query.Get("scope"))
		assert.Equal(t, "S256", query.Get("code_challenge_method"))
		assert.NotContains(t, authURL.String(), "the-verifier")
		assert.NotContains(t, authURL.String(), "app-secret")
	})
	t.Run("exchange", func(t *testing.T) {
		fake := newFakeMicrosoft(t)

		credential, err := fake.provider.ExchangeCode(context.Background(), "the-code", "the-verifier")

		require.NoError(t, err)
		require.Len(t, fake.tokenRequests, 1)
		assert.Equal(t, "the-code", fake.tokenRequests[0].Get("code"))
		assert.Equal(t, "the-verifier", fake.tokenRequests[0].Get("code_verifier"))
		assert.Equal(t, "app-secret", fake.tokenRequests[0].Get("client_secret"))

		outcome := fake.fetch(t, credential, map[string]any{})
		require.NoError(t, outcome.err)
		assert.Empty(t, outcome.saved, "the token is still valid")
	})
	t.Run("without a refresh token", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.tokenAnswer = func(w http.ResponseWriter) {
			writeJSON(w, http.StatusOK, map[string]any{"access_token": "access-1"})
		}

		_, err := fake.provider.ExchangeCode(context.Background(), "the-code", "the-verifier")

		require.Error(t, err)
	})
}

func TestProvider_ValidateConfig(t *testing.T) {
	provider := NewProvider()
	for name, test := range map[string]struct {
		config   map[string]any
		expected map[string]any
	}{
		"defaults": {
			config:   map[string]any{},
			expected: map[string]any{"days_ahead": float64(30)},
		},
		"all": {
			config: map[string]any{
				"days_ahead":      7,
				"include_private": true,
			},
			expected: map[string]any{
				"days_ahead":      float64(7),
				"include_private": true,
			},
		},
		"too many days":  {config: map[string]any{"days_ahead": 91}},
		"negative days":  {config: map[string]any{"days_ahead": -1}},
		"unknown option": {config: map[string]any{"calendar": "x"}},
	} {
		t.Run(name, func(t *testing.T) {
			err := provider.ValidateConfig(test.config, false)
			if test.expected == nil {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, test.expected, test.config)
		})
	}
}

func TestProvider_Fetch(t *testing.T) {
	valid := time.Now().Add(time.Hour)

	t.Run("request", func(t *testing.T) {
		fake := newFakeMicrosoft(t)

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{"days_ahead": 7})

		require.NoError(t, outcome.err)
		assert.Empty(t, outcome.result.Tasks)
		assert.True(t, outcome.result.Complete)
		require.Len(t, fake.graphRequests, 1)
		assert.Equal(t, []string{
			`outlook.timezone="UTC"`,
			`IdType="ImmutableId"`,
		}, fake.graphRequests[0].Header.Values("Prefer"))
		query := fake.graphRequests[0].URL.Query()
		start, err := time.Parse(time.RFC3339, query.Get("startDateTime"))
		require.NoError(t, err)
		end, err := time.Parse(time.RFC3339, query.Get("endDateTime"))
		require.NoError(t, err)
		assert.WithinDuration(t, time.Now(), start, time.Minute)
		assert.Equal(t, 7*24*time.Hour, end.Sub(start))
	})
	t.Run("changed settings", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		credential := testCredential(t, valid)
		first := fake.fetch(t, credential, map[string]any{})
		require.NoError(t, first.err)
		assert.False(t, first.result.SettingsChanged)

		same := fake.fetchAfter(t, credential, map[string]any{"days_ahead": 30}, first.result.Cursor)
		require.NoError(t, same.err)
		assert.False(t, same.result.SettingsChanged)

		fewerDays := fake.fetchAfter(t, credential, map[string]any{"days_ahead": 7}, first.result.Cursor)
		require.NoError(t, fewerDays.err)
		assert.True(t, fewerDays.result.SettingsChanged)

		withPrivate := fake.fetchAfter(t, credential, map[string]any{"include_private": true}, first.result.Cursor)
		require.NoError(t, withPrivate.err)
		withoutPrivate := fake.fetchAfter(t, credential, map[string]any{}, withPrivate.result.Cursor)
		require.NoError(t, withoutPrivate.err)
		assert.True(t, withoutPrivate.result.SettingsChanged)
	})
	t.Run("event", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events, testEvent("1", map[string]any{
			"location": map[string]any{"displayName": "Room [1](https://evil.example.com)\n# Big"},
		}))

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, outcome.err)
		require.Len(t, outcome.result.Tasks, 1)
		task := outcome.result.Tasks[0]
		assert.Equal(t, "Event 1", task.Title)
		assert.Equal(t, "https://outlook.office365.com/owa/?itemid=1", task.URL)
		assert.Equal(t, time.Date(2026, 3, 2, 9, 30, 0, 0, time.UTC), task.StartDate)
		assert.Equal(t, time.Date(2026, 3, 2, 10, 0, 0, 0, time.UTC), task.EndDate)
		assert.Equal(t, task.EndDate, task.DueDate)
		assert.Equal(t, "[Outlook](<https://outlook.office365.com/owa/?itemid=1>)\n\nRoom \\[1\\]\\(https://evil\\.example\\.com\\) \\# Big", task.Description)
	})
	t.Run("all-day event in the timezone of the owner", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events, testEvent("1", map[string]any{
			"isAllDay": true,
			"start": map[string]any{
				"dateTime": "2026-03-02T00:00:00.0000000",
				"timeZone": "UTC",
			},
			"end": map[string]any{
				"dateTime": "2026-03-04T00:00:00.0000000",
				"timeZone": "UTC",
			},
		}))

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, outcome.err)
		task := outcome.result.Tasks[0]
		assert.Equal(t, "2026-03-02T00:00:00+01:00", task.StartDate.Format(time.RFC3339))
		assert.Equal(t, "2026-03-03T23:59:00+01:00", task.EndDate.Format(time.RFC3339))
		assert.Equal(t, task.EndDate, task.DueDate)
	})
	t.Run("cancelled, declined and untitled", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events,
			testEvent("1", map[string]any{"isCancelled": true}),
			testEvent("2", map[string]any{"responseStatus": map[string]any{"response": "declined"}}),
			testEvent("3", map[string]any{"subject": nil}),
		)

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, outcome.err)
		require.Len(t, outcome.result.Tasks, 3)
		assert.True(t, outcome.result.Tasks[0].Done)
		assert.True(t, outcome.result.Tasks[1].Done)
		assert.False(t, outcome.result.Tasks[2].Done)
		assert.Equal(t, "Outlook", outcome.result.Tasks[2].Title)
	})
	t.Run("private events", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events,
			testEvent("1", nil),
			testEvent("2", map[string]any{"sensitivity": "private"}),
			testEvent("3", map[string]any{"sensitivity": "confidential"}),
			testEvent("4", map[string]any{"sensitivity": nil}),
		)

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, outcome.err)
		require.Len(t, outcome.result.Tasks, 1)
		assert.Equal(t, "Event 1", outcome.result.Tasks[0].Title)
		assert.Len(t, outcome.result.Kept, 3)

		fake.events[1]["isCancelled"] = true
		outcome = fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, outcome.err)
		assert.Len(t, outcome.result.Tasks, 1)
		kept := outcome.result.Kept
		assert.Len(t, kept, 2)

		outcome = fake.fetch(t, testCredential(t, valid), map[string]any{"include_private": true})
		require.NoError(t, outcome.err)
		require.Len(t, outcome.result.Tasks, 4)
		assert.Empty(t, outcome.result.Kept)
		assert.Equal(t, []string{outcome.result.Tasks[2].ID, outcome.result.Tasks[3].ID}, kept)
	})
	t.Run("missing events", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events, testEvent("1", nil), testEvent("2", nil))
		before := fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, before.err)
		require.Len(t, before.result.Tasks, 2)
		fake.openEvents = []string{before.result.Tasks[0].ID, before.result.Tasks[1].ID}
		fake.graphRequests = nil

		same := fake.fetch(t, testCredential(t, valid), map[string]any{"days_ahead": 7})
		require.NoError(t, same.err)
		assert.False(t, same.result.Unverified)
		require.Len(t, fake.graphRequests, 1, "must not ask for later events")

		// The second one is postponed, the third one was never in the period.
		fake.events = fake.events[:1]
		fake.later = []map[string]any{testEvent("2", map[string]any{"subject": "Postponed"}), testEvent("3", nil)}
		postponed := fake.fetch(t, testCredential(t, valid), map[string]any{"days_ahead": 7})
		require.NoError(t, postponed.err)
		require.Len(t, postponed.result.Tasks, 2)
		assert.Equal(t, before.result.Tasks[1].ID, postponed.result.Tasks[1].ID)
		assert.Equal(t, "Postponed", postponed.result.Tasks[1].Title)
		assert.False(t, postponed.result.Unverified)
		require.Len(t, fake.graphRequests, 3)
		assert.Equal(t, fake.graphRequests[1].URL.Query().Get("endDateTime"), fake.graphRequests[2].URL.Query().Get("startDateTime"))

		fake.later = []map[string]any{}
		deleted := fake.fetch(t, testCredential(t, valid), map[string]any{"days_ahead": 7})
		require.NoError(t, deleted.err)
		assert.Len(t, deleted.result.Tasks, 1)
		assert.False(t, deleted.result.Unverified)

		fake.later = nil
		failed := fake.fetch(t, testCredential(t, valid), map[string]any{"days_ahead": 7})
		require.NoError(t, failed.err)
		assert.Len(t, failed.result.Tasks, 1)
		assert.True(t, failed.result.Unverified)
	})
	t.Run("private and cancelled", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.events = append(fake.events, testEvent("1", nil))
		before := fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, before.err)
		require.Len(t, before.result.Tasks, 1)
		id := before.result.Tasks[0].ID
		fake.openEvents = []string{id}
		fake.graphRequests = nil
		fake.events[0]["sensitivity"] = "private"
		fake.events[0]["isCancelled"] = true

		cancelled := fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, cancelled.err)
		assert.Empty(t, cancelled.result.Tasks)
		assert.Empty(t, cancelled.result.Kept)
		assert.Equal(t, []string{id}, cancelled.result.Finished)
		assert.Len(t, fake.graphRequests, 1, "must not ask for later events")

		// Another event is missing, and it can't be found out why.
		fake.openEvents = append(fake.openEvents, "other")
		cancelled = fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, cancelled.err)
		assert.Equal(t, []string{id}, cancelled.result.Finished)
		assert.True(t, cancelled.result.Unverified)
	})
	t.Run("series", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		occurrence := func(id string, originalStart string) map[string]any {
			return testEvent(id, map[string]any{
				"seriesMasterId": "series",
				"originalStart":  originalStart,
			})
		}
		fake.events = append(fake.events,
			occurrence("1", "2026-03-02T09:30:00Z"),
			occurrence("2", "2026-03-09T09:30:00Z"),
		)
		before := fake.fetch(t, testCredential(t, valid), map[string]any{})
		require.NoError(t, before.err)
		// Became an exception with its own id.
		fake.events[1] = occurrence("changed", "2026-03-09T09:30:00Z")

		after := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, after.err)
		assert.NotEqual(t, after.result.Tasks[0].ID, after.result.Tasks[1].ID)
		assert.Equal(t, before.result.Tasks[1].ID, after.result.Tasks[1].ID)
	})
	t.Run("pages", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		for i := range 2*pageSize + 1 {
			fake.events = append(fake.events, testEvent(strconv.Itoa(i), nil))
		}

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, outcome.err)
		assert.Len(t, outcome.result.Tasks, 2*pageSize+1)
		assert.Len(t, fake.graphRequests, 3)
		assert.False(t, outcome.result.HasMore)
	})
	t.Run("too many events", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		for i := range maxEvents + 1 {
			fake.events = append(fake.events, testEvent(strconv.Itoa(i), nil))
		}

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		requireFetchError(t, outcome.err, models.IntegrationErrorConfig)
	})
}

func TestProvider_Tokens(t *testing.T) {
	valid := time.Now().Add(time.Hour)
	expired := time.Now().Add(-time.Hour)
	savedToken := func(t *testing.T, outcome *fetchOutcome) *oauth2.Token {
		t.Helper()
		require.Len(t, outcome.saved, 1)
		token := &oauth2.Token{}
		require.NoError(t, json.Unmarshal([]byte(outcome.saved[0]), token))
		return token
	}

	t.Run("expired", func(t *testing.T) {
		fake := newFakeMicrosoft(t)

		outcome := fake.fetch(t, testCredential(t, expired), map[string]any{})

		require.NoError(t, outcome.err)
		assert.Equal(t, "refresh-0", fake.tokenRequests[0].Get("refresh_token"))
		assert.Equal(t, "refresh-1", savedToken(t, outcome).RefreshToken)
	})
	t.Run("without a new refresh token", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.validToken = "access-1"
		fake.tokenAnswer = func(w http.ResponseWriter) {
			writeJSON(w, http.StatusOK, map[string]any{
				"access_token": "access-1",
				"expires_in":   3600,
			})
		}

		outcome := fake.fetch(t, testCredential(t, expired), map[string]any{})

		require.NoError(t, outcome.err)
		assert.Equal(t, "refresh-0", savedToken(t, outcome).RefreshToken)
	})
	t.Run("revoked before it expired", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.validToken = "another"

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		require.NoError(t, outcome.err)
		assert.Equal(t, "access-1", savedToken(t, outcome).AccessToken)
		assert.Len(t, fake.graphRequests, 2)
	})
	t.Run("rejected again after renewing", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.graphAnswer = func(w http.ResponseWriter) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{})
		}

		outcome := fake.fetch(t, testCredential(t, valid), map[string]any{})

		requireFetchError(t, outcome.err, models.IntegrationErrorAuth)
		assert.Len(t, fake.graphRequests, 2)
	})
	for name, test := range map[string]struct {
		status   int
		error    string
		expected models.IntegrationSyncError
	}{
		"access revoked": {
			status:   http.StatusBadRequest,
			error:    "invalid_grant",
			expected: models.IntegrationErrorAuth,
		},
		"client secret expired": {
			status:   http.StatusUnauthorized,
			error:    "invalid_client",
			expected: models.IntegrationErrorConfig,
		},
		"too many requests": {
			status:   http.StatusTooManyRequests,
			error:    "temporarily_unavailable",
			expected: models.IntegrationErrorRateLimited,
		},
		"outage": {
			status:   http.StatusServiceUnavailable,
			error:    "temporarily_unavailable",
			expected: models.IntegrationErrorUnavailable,
		},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeMicrosoft(t)
			fake.tokenAnswer = func(w http.ResponseWriter) {
				writeJSON(w, test.status, map[string]any{"error": test.error})
			}

			outcome := fake.fetch(t, testCredential(t, expired), map[string]any{})

			requireFetchError(t, outcome.err, test.expected)
			assert.Empty(t, outcome.saved)
		})
	}
	t.Run("not connected", func(t *testing.T) {
		fake := newFakeMicrosoft(t)

		outcome := fake.fetch(t, "", map[string]any{})

		requireFetchError(t, outcome.err, models.IntegrationErrorAuth)
		assert.Empty(t, fake.tokenRequests)
	})
}

func TestProvider_Failures(t *testing.T) {
	for name, test := range map[string]struct {
		answer   func(w http.ResponseWriter)
		expected models.IntegrationSyncError
	}{
		"no mailbox": {
			answer: func(w http.ResponseWriter) {
				writeJSON(w, http.StatusNotFound, map[string]any{})
			},
			expected: models.IntegrationErrorNotFound,
		},
		"outage": {
			answer: func(w http.ResponseWriter) {
				http.Error(w, "<html>Bad Gateway</html>", http.StatusBadGateway)
			},
			expected: models.IntegrationErrorUnavailable,
		},
		"answer without events": {
			answer: func(w http.ResponseWriter) {
				writeJSON(w, http.StatusOK, map[string]any{})
			},
			expected: models.IntegrationErrorUnavailable,
		},
		"next page on another host": {
			answer: func(w http.ResponseWriter) {
				writeJSON(w, http.StatusOK, map[string]any{
					"value":           []any{},
					"@odata.nextLink": "https://evil.example.com/",
				})
			},
			expected: models.IntegrationErrorUnavailable,
		},
		"another timezone": {
			answer: func(w http.ResponseWriter) {
				writeJSON(w, http.StatusOK, map[string]any{
					"value": []any{testEvent("1", map[string]any{
						"start": map[string]any{
							"dateTime": "2026-03-02T09:30:00.0000000",
							"timeZone": "W. Europe Standard Time",
						},
					})},
				})
			},
			expected: models.IntegrationErrorUnavailable,
		},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeMicrosoft(t)
			fake.graphAnswer = test.answer

			outcome := fake.fetch(t, testCredential(t, time.Now().Add(time.Hour)), map[string]any{})

			requireFetchError(t, outcome.err, test.expected)
		})
	}
	t.Run("rate limit", func(t *testing.T) {
		fake := newFakeMicrosoft(t)
		fake.graphAnswer = func(w http.ResponseWriter) {
			w.Header().Set("Retry-After", "120")
			writeJSON(w, http.StatusTooManyRequests, map[string]any{})
		}

		outcome := fake.fetch(t, testCredential(t, time.Now().Add(time.Hour)), map[string]any{})

		retryAt := requireFetchError(t, outcome.err, models.IntegrationErrorRateLimited)
		assert.WithinDuration(t, time.Now().Add(2*time.Minute), retryAt, 10*time.Second)
	})
}

func TestIsConfigured(t *testing.T) {
	newFakeMicrosoft(t)
	assert.True(t, IsConfigured())

	config.IntegrationsOutlookClientSecret.Set("")
	assert.False(t, IsConfigured())
}
