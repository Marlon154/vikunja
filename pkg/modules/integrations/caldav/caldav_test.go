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

package caldav

import (
	"context"
	"encoding/xml"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/richtext"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMain(m *testing.M) {
	log.InitLogger()
	config.InitDefaultConfig()
	m.Run()
}

var testNow = time.Date(2026, 6, 10, 12, 0, 0, 0, time.UTC)

const (
	calendarProps = `<D:resourcetype><D:collection/><C:calendar/></D:resourcetype>`
	allComponents = `<C:supported-calendar-component-set><C:comp name="VEVENT"/><C:comp name="VTODO"/></C:supported-calendar-component-set>`
)

// fakeServer answers like a CalDAV server with a single calendar at /alice/work/.
type fakeServer struct {
	provider *Provider
	url      string
	props    string
	events   []string
	todos    []string
	// Events after the imported period, which are only asked for when an open one is missing.
	later       []string
	laterStatus int
	openEvents  []string
	// Appended to the answers of both reports.
	extra    string
	status   int
	header   map[string]string
	requests []string
}

func newFakeServer(t *testing.T) *fakeServer {
	t.Helper()
	fake := &fakeServer{props: calendarProps + allComponents}
	server := httptest.NewTLSServer(fake)
	t.Cleanup(server.Close)

	fake.provider = newProvider(server.Client())
	fake.provider.now = func() time.Time { return testNow }
	fake.url = server.URL + "/alice/work/"
	return fake
}

func (f *fakeServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.requests = append(f.requests, r.Method+" "+r.Header.Get("Depth")+" "+r.URL.Path+" "+string(body))
	username, password, _ := r.BasicAuth()
	for name, value := range f.header {
		w.Header().Set(name, value)
	}
	switch {
	case username != "alice" || password != "secret":
		w.WriteHeader(http.StatusUnauthorized)
		return
	case f.status != 0:
		w.WriteHeader(f.status)
		return
	}

	isLater := strings.Contains(string(body), `<C:time-range start="202607`)
	if isLater && f.laterStatus != 0 {
		w.WriteHeader(f.laterStatus)
		return
	}

	w.WriteHeader(http.StatusMultiStatus)
	_, _ = io.WriteString(w, `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">`)
	defer func() { _, _ = io.WriteString(w, `</D:multistatus>`) }()
	if r.Method == "PROPFIND" {
		_, _ = io.WriteString(w, `<D:response><D:href>/alice/work/</D:href><D:propstat><D:prop>`+f.props+
			`</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`)
		return
	}
	items := f.todos
	if strings.Contains(string(body), "VEVENT") {
		items = f.events
	}
	if isLater {
		items = f.later
	}
	for _, item := range items {
		_, _ = io.WriteString(w, `<D:response><D:href>/alice/work/1.ics</D:href><D:propstat><D:prop><C:calendar-data>`)
		_ = xml.EscapeText(w, []byte(item))
		_, _ = io.WriteString(w, `</C:calendar-data></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`)
	}
	_, _ = io.WriteString(w, f.extra)
}

func (f *fakeServer) config(changes map[string]any) map[string]any {
	cfg := map[string]any{
		"url":           f.url,
		"username":      "alice",
		"import_events": true,
		"import_tasks":  true,
	}
	for key, value := range changes {
		cfg[key] = value
	}
	return cfg
}

func (f *fakeServer) fetch(t *testing.T, changes map[string]any, cursor string) (*models.IntegrationFetchResult, error) {
	t.Helper()
	location, err := time.LoadLocation("Europe/Berlin")
	require.NoError(t, err)
	return f.provider.Fetch(context.Background(), &models.IntegrationFetchRequest{
		Config:     f.config(changes),
		Credential: "secret",
		Cursor:     cursor,
		Location:   location,
		OpenEvents: func() ([]string, error) { return f.openEvents, nil },
	})
}

// component wraps the lines in a calendar with one event or todo.
func component(name string, lines ...string) string {
	all := append([]string{"BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:" + name}, lines...)
	all = append(all, "END:"+name, "END:VCALENDAR", "")
	return strings.Join(all, "\r\n")
}

func event(lines ...string) string {
	return component("VEVENT", append([]string{"UID:event", "SUMMARY:Event"}, lines...)...)
}

func todo(lines ...string) string {
	return component("VTODO", append([]string{"UID:todo", "SUMMARY:Todo"}, lines...)...)
}

func assertFetchError(t *testing.T, err error, code models.IntegrationSyncError) {
	t.Helper()
	var fetchErr *models.IntegrationFetchError
	require.ErrorAs(t, err, &fetchErr)
	assert.Equal(t, code, fetchErr.Code)
	assert.NotContains(t, err.Error(), "secret")
}

func TestFetch(t *testing.T) {
	t.Run("events and tasks", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.events = []string{event("DTSTART:20260611T080000Z", "DTEND:20260611T090000Z")}
		fake.todos = []string{todo()}

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		require.Len(t, result.Tasks, 2)
		assert.Equal(t, "Event", result.Tasks[0].Title)
		assert.Equal(t, "Todo", result.Tasks[1].Title)
		assert.True(t, result.Complete)
		assert.False(t, result.SettingsChanged)
		require.Len(t, fake.requests, 3)
		assert.True(t, strings.HasPrefix(fake.requests[0], "PROPFIND 0 /alice/work/ "))
		assert.True(t, strings.HasPrefix(fake.requests[1], "REPORT 1 /alice/work/ "))
		assert.Contains(t, fake.requests[1], `<C:expand start="20260609T120000Z" end="20260711T120000Z"/>`)
		assert.Contains(t, fake.requests[1], `<C:time-range start="20260609T120000Z" end="20260711T120000Z"/>`)
	})
	t.Run("only what is chosen", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.events = []string{event("DTSTART:20260611T080000Z")}
		fake.todos = []string{todo()}

		result, err := fake.fetch(t, map[string]any{"import_events": false}, "")
		require.NoError(t, err)
		require.Len(t, result.Tasks, 1)
		assert.Equal(t, "Todo", result.Tasks[0].Title)

		result, err = fake.fetch(t, map[string]any{"import_tasks": false}, "")
		require.NoError(t, err)
		require.Len(t, result.Tasks, 1)
		assert.Equal(t, "Event", result.Tasks[0].Title)
	})
	t.Run("only what the calendar supports", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.props = calendarProps + `<C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>`
		fake.todos = []string{todo()}

		result, err := fake.fetch(t, nil, "")
		require.NoError(t, err)
		assert.Len(t, result.Tasks, 1)
		assert.Len(t, fake.requests, 2)

		_, err = fake.fetch(t, map[string]any{"import_tasks": false}, "")
		assertFetchError(t, err, models.IntegrationErrorConfig)
	})
	t.Run("calendar without a list of components", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.props = calendarProps
		fake.todos = []string{todo()}

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Len(t, result.Tasks, 1)
	})
	t.Run("changed settings", func(t *testing.T) {
		fake := newFakeServer(t)
		first, err := fake.fetch(t, nil, "")
		require.NoError(t, err)

		same, err := fake.fetch(t, nil, first.Cursor)
		require.NoError(t, err)
		assert.False(t, same.SettingsChanged)

		changed, err := fake.fetch(t, map[string]any{"import_events": false}, first.Cursor)
		require.NoError(t, err)
		assert.True(t, changed.SettingsChanged)
	})
	t.Run("too many items", func(t *testing.T) {
		fake := newFakeServer(t)
		for range maxItems + 1 {
			fake.todos = append(fake.todos, todo())
		}

		_, err := fake.fetch(t, nil, "")

		assertFetchError(t, err, models.IntegrationErrorConfig)
	})
}

func TestFetch_Errors(t *testing.T) {
	for name, test := range map[string]struct {
		prepare func(fake *fakeServer)
		code    models.IntegrationSyncError
	}{
		"not a calendar": {
			prepare: func(fake *fakeServer) { fake.props = `<D:resourcetype><D:collection/></D:resourcetype>` },
			code:    models.IntegrationErrorNotFound,
		},
		"missing": {
			prepare: func(fake *fakeServer) { fake.status = http.StatusNotFound },
			code:    models.IntegrationErrorNotFound,
		},
		"web page": {
			prepare: func(fake *fakeServer) { fake.status = http.StatusOK },
			code:    models.IntegrationErrorNotFound,
		},
		"server error": {
			prepare: func(fake *fakeServer) { fake.status = http.StatusBadGateway },
			code:    models.IntegrationErrorUnavailable,
		},
		"incomplete list": {
			prepare: func(fake *fakeServer) {
				fake.todos = []string{todo()}
				fake.extra = `<D:response><D:href>/alice/work/</D:href><D:status>HTTP/1.1 507 Insufficient Storage</D:status></D:response>`
			},
			code: models.IntegrationErrorUnavailable,
		},
		"broken xml": {
			prepare: func(fake *fakeServer) { fake.extra = `<D:response>` },
			code:    models.IntegrationErrorUnavailable,
		},
		"unexpanded recurring event": {
			prepare: func(fake *fakeServer) {
				fake.events = []string{event("DTSTART:20260601T080000Z", "RRULE:FREQ=DAILY")}
			},
			code: models.IntegrationErrorConfig,
		},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeServer(t)
			test.prepare(fake)

			_, err := fake.fetch(t, nil, "")

			assertFetchError(t, err, test.code)
		})
	}

	t.Run("wrong password", func(t *testing.T) {
		fake := newFakeServer(t)
		// A server can send back what it got.
		fake.header = map[string]string{"WWW-Authenticate": `Digest realm="secret"`}
		_, err := fake.fetch(t, map[string]any{"username": "bob"}, "")
		assertFetchError(t, err, models.IntegrationErrorAuth)
		assert.Len(t, fake.requests, 1)
	})
	t.Run("rate limit", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.status = http.StatusTooManyRequests
		fake.header = map[string]string{"Retry-After": "3600"}

		_, err := fake.fetch(t, nil, "")

		assertFetchError(t, err, models.IntegrationErrorRateLimited)
		var fetchErr *models.IntegrationFetchError
		require.ErrorAs(t, err, &fetchErr)
		assert.WithinDuration(t, time.Now().Add(time.Hour), fetchErr.RetryAt, time.Minute)
	})
	t.Run("redirect is not followed", func(t *testing.T) {
		target := newFakeServer(t)
		fake := newFakeServer(t)
		fake.status = http.StatusTemporaryRedirect
		fake.header = map[string]string{"Location": target.url}

		_, err := fake.fetch(t, nil, "")

		assertFetchError(t, err, models.IntegrationErrorNotFound)
		assert.Empty(t, target.requests)
	})
	t.Run("item deleted in the meantime", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.todos = []string{todo()}
		fake.extra = `<D:response><D:href>/alice/work/2.ics</D:href><D:status>HTTP/1.1 404 Not Found</D:status></D:response>`

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Len(t, result.Tasks, 1)
	})
	t.Run("private address", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.provider = NewProvider()

		_, err := fake.fetch(t, nil, "")

		assertFetchError(t, err, models.IntegrationErrorHostNotAllowed)
		assert.Empty(t, fake.requests)
	})
	t.Run("private address allowed by the admin", func(t *testing.T) {
		config.OutgoingRequestsAllowNonRoutableIPs.Set(true)
		t.Cleanup(func() { config.OutgoingRequestsAllowNonRoutableIPs.Set(false) })
		fake := newFakeServer(t)
		server := httptest.NewServer(fake)
		t.Cleanup(server.Close)
		fake.provider = NewProvider()

		_, err := fake.fetch(t, map[string]any{"url": server.URL + "/alice/work/"}, "")

		require.NoError(t, err)
		assert.NotEmpty(t, fake.requests)
	})
	t.Run("address saved while private ones were allowed", func(t *testing.T) {
		fake := newFakeServer(t)
		_, err := fake.fetch(t, map[string]any{"url": "http://127.0.0.1/alice/work/"}, "")
		assertFetchError(t, err, models.IntegrationErrorConfig)
	})
	t.Run("huge answer", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.extra = `<D:responsedescription>` + strings.Repeat("a", maxResponseSize) + `</D:responsedescription>`

		_, err := fake.fetch(t, nil, "")

		assertFetchError(t, err, models.IntegrationErrorUnavailable)
	})
	t.Run("server which never answers", func(t *testing.T) {
		stop := make(chan struct{})
		server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-stop }))
		t.Cleanup(server.Close)
		t.Cleanup(func() { close(stop) })
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()

		_, err := newProvider(server.Client()).Fetch(ctx, &models.IntegrationFetchRequest{
			Config: map[string]any{
				"url":          server.URL,
				"username":     "alice",
				"import_tasks": true,
			},
			Credential: "secret",
			Location:   time.UTC,
		})

		assertFetchError(t, err, models.IntegrationErrorUnavailable)
		assert.Positive(t, NewProvider().client.Timeout)
	})
}

func fetchOne(t *testing.T, fake *fakeServer) *models.ExternalTask {
	t.Helper()
	result, err := fake.fetch(t, nil, "")
	require.NoError(t, err)
	require.Len(t, result.Tasks, 1)
	return result.Tasks[0]
}

func TestFetch_EventDates(t *testing.T) {
	for name, test := range map[string]struct {
		lines           []string
		start, end, due string
	}{
		"utc": {
			lines: []string{"DTSTART:20260611T080000Z", "DTEND:20260611T090000Z"},
			start: "2026-06-11T08:00:00Z",
			end:   "2026-06-11T09:00:00Z",
			due:   "2026-06-11T09:00:00Z",
		},
		"timezone and duration": {
			lines: []string{"DTSTART;TZID=America/New_York:20260611T080000", "DURATION:PT90M"},
			start: "2026-06-11T12:00:00Z",
			end:   "2026-06-11T13:30:00Z",
			due:   "2026-06-11T13:30:00Z",
		},
		"timezone of outlook": {
			lines: []string{"DTSTART;TZID=Tokyo Standard Time:20260611T180000"},
			start: "2026-06-11T09:00:00Z",
			end:   "2026-06-11T09:00:00Z",
			due:   "2026-06-11T09:00:00Z",
		},
		"timezone with a prefix": {
			lines: []string{"DTSTART;TZID=/mozilla.org/20050126_1/Asia/Tokyo:20260611T180000"},
			start: "2026-06-11T09:00:00Z",
			end:   "2026-06-11T09:00:00Z",
			due:   "2026-06-11T09:00:00Z",
		},
		"unknown timezone": {
			lines: []string{"DTSTART;TZID=My zone:20260611T100000"},
			start: "2026-06-11T08:00:00Z",
			end:   "2026-06-11T08:00:00Z",
			due:   "2026-06-11T08:00:00Z",
		},
		"without a timezone": {
			lines: []string{"DTSTART:20260611T100000"},
			start: "2026-06-11T08:00:00Z",
			end:   "2026-06-11T08:00:00Z",
			due:   "2026-06-11T08:00:00Z",
		},
		"whole days": {
			lines: []string{"DTSTART;VALUE=DATE:20260611", "DTEND;VALUE=DATE:20260613"},
			start: "2026-06-10T22:00:00Z",
			end:   "2026-06-12T21:59:00Z",
			due:   "2026-06-12T21:59:00Z",
		},
		"whole day without an end": {
			lines: []string{"DTSTART;VALUE=DATE:20260611"},
			start: "2026-06-10T22:00:00Z",
			end:   "2026-06-11T21:59:00Z",
			due:   "2026-06-11T21:59:00Z",
		},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeServer(t)
			fake.events = []string{event(test.lines...)}

			task := fetchOne(t, fake)

			assert.Equal(t, test.start, task.StartDate.UTC().Format(time.RFC3339))
			assert.Equal(t, test.end, task.EndDate.UTC().Format(time.RFC3339))
			assert.Equal(t, test.due, task.DueDate.UTC().Format(time.RFC3339))
		})
	}
}

func TestFetch_TaskDates(t *testing.T) {
	for name, test := range map[string]struct {
		lines []string
		start string
		due   string
	}{
		"none": {},
		"due at a time": {
			lines: []string{"DUE;TZID=Europe/Berlin:20260611T100000"},
			due:   "2026-06-11T08:00:00Z",
		},
		"due on a day": {
			lines: []string{"DTSTART;VALUE=DATE:20260611", "DUE;VALUE=DATE:20260612"},
			start: "2026-06-10T22:00:00Z",
			due:   "2026-06-12T21:59:00Z",
		},
		"duration": {
			lines: []string{"DTSTART:20260611T080000Z", "DURATION:P1D"},
			start: "2026-06-11T08:00:00Z",
			due:   "2026-06-12T08:00:00Z",
		},
		"overdue": {
			lines: []string{"DUE:20200101T080000Z"},
			due:   "2020-01-01T08:00:00Z",
		},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeServer(t)
			fake.todos = []string{todo(test.lines...)}
			format := func(date time.Time) string {
				if date.IsZero() {
					return ""
				}
				return date.UTC().Format(time.RFC3339)
			}

			task := fetchOne(t, fake)

			assert.Equal(t, test.start, format(task.StartDate))
			assert.Equal(t, test.due, format(task.DueDate))
			assert.True(t, task.EndDate.IsZero())
		})
	}
}

func TestFetch_Skipped(t *testing.T) {
	future := "DTSTART:20260611T080000Z"
	for name, item := range map[string]string{
		"over":                       event("DTSTART:20260610T080000Z", "DTEND:20260610T120000Z"),
		"over in the owner's zone":   event("DTSTART;VALUE=DATE:20260609"),
		"too far away":               event("DTSTART:20260711T080000Z"),
		"cancelled":                  event(future, "STATUS:CANCELLED"),
		"private":                    event(future, "CLASS:PRIVATE"),
		"confidential":               event(future, "CLASS:CONFIDENTIAL"),
		"unknown class":              event(future, "CLASS:X-SECRET"),
		"without a date":             event(),
		"with a broken date":         event("DTSTART:tomorrow"),
		"without a uid":              component("VEVENT", future),
		"not a calendar":             "hello",
		"done":                       todo("STATUS:COMPLETED"),
		"done without a status":      todo("COMPLETED:20260101T000000Z"),
		"cancelled task":             todo("STATUS:CANCELLED"),
		"changed repetition of task": todo("RECURRENCE-ID:20260611T080000Z"),
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeServer(t)
			if strings.Contains(item, "VTODO") {
				fake.todos = []string{item}
			} else {
				fake.events = []string{item}
			}

			result, err := fake.fetch(t, nil, "")

			require.NoError(t, err)
			assert.Empty(t, result.Tasks)
		})
	}

	t.Run("private is imported on request", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.events = []string{event(future, "CLASS:PRIVATE")}
		result, err := fake.fetch(t, map[string]any{"include_private": true}, "")
		require.NoError(t, err)
		assert.Len(t, result.Tasks, 1)
	})
	t.Run("running event", func(t *testing.T) {
		fake := newFakeServer(t)
		fake.events = []string{event("DTSTART:20260610T110000Z", "DTEND:20260610T130000Z")}
		fetchOne(t, fake)
	})
}

// The task of an item which still exists must not be completed.
func TestFetch_Kept(t *testing.T) {
	future := "DTSTART:20260611T080000Z"
	tooManyParameters := "X-TEST" + strings.Repeat(";A=b", 101) + ":1"
	for name, test := range map[string]struct {
		item string
		kept bool
	}{
		"broken date":              {item: event("DTSTART:tomorrow"), kept: true},
		"broken line":              {item: event(future, "hello"), kept: true},
		"broken status":            {item: event(future, "STATUS;:CANCELLED"), kept: true},
		"too many parameters":      {item: event(future, tooManyParameters), kept: true},
		"too long description":     {item: event(future, "DESCRIPTION:"+strings.Repeat("a", 1<<20)), kept: true},
		"incomplete":               {item: strings.Split(event(future), "END:VEVENT")[0], kept: true},
		"broken task":              {item: todo("DUE:tomorrow"), kept: true},
		"private":                  {item: event(future, "CLASS:PRIVATE"), kept: true},
		"private task":             {item: todo("CLASS:PRIVATE"), kept: true},
		"broken and cancelled":     {item: event("DTSTART:tomorrow", "STATUS:CANCELLED")},
		"private and cancelled":    {item: event(future, "CLASS:PRIVATE", "STATUS:CANCELLED")},
		"private and over":         {item: event("DTSTART:20260610T080000Z", "CLASS:PRIVATE")},
		"private and done":         {item: todo("CLASS:PRIVATE", "STATUS:COMPLETED")},
		"broken without a uid":     {item: component("VEVENT", "DTSTART:tomorrow")},
		"only the alarm has a uid": {item: component("VEVENT", "BEGIN:VALARM", "UID:event", "END:VALARM", "DTSTART:tomorrow")},
	} {
		t.Run(name, func(t *testing.T) {
			fake := newFakeServer(t)
			items, readable := &fake.events, event(future)
			if strings.Contains(test.item, "VTODO") {
				items, readable = &fake.todos, todo()
			}
			*items = []string{readable}
			id := fetchOne(t, fake).ID

			*items = []string{test.item}
			result, err := fake.fetch(t, nil, "")

			require.NoError(t, err)
			assert.Empty(t, result.Tasks)
			assert.True(t, result.Complete)
			if test.kept {
				assert.Equal(t, []string{id}, result.Kept)
			} else {
				assert.Empty(t, result.Kept)
			}
		})
	}

	t.Run("one broken event of a series", func(t *testing.T) {
		series := func(second string) string {
			occurrence := func(day string, line string) string {
				return strings.Join([]string{"BEGIN:VEVENT", "UID:series", "RECURRENCE-ID:" + day, "DTSTART:" + day, line, "END:VEVENT", ""}, "\r\n")
			}
			return "BEGIN:VCALENDAR\r\n" + occurrence("20260611T080000Z", "SUMMARY:1") + occurrence("20260612T080000Z", second) +
				occurrence("20260613T080000Z", "SUMMARY:3") + "END:VCALENDAR\r\n"
		}
		fake := newFakeServer(t)
		fake.events = []string{series("SUMMARY:2")}
		before, err := fake.fetch(t, nil, "")
		require.NoError(t, err)
		require.Len(t, before.Tasks, 3)
		fake.events = []string{series("hello")}

		after, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		require.Len(t, after.Tasks, 2)
		assert.Equal(t, "3", after.Tasks[1].Title)
		assert.Equal(t, []string{before.Tasks[1].ID}, after.Kept)
	})
}

func TestFetch_Postponed(t *testing.T) {
	const uidOther = "UID:other"
	prepare := func(t *testing.T) (fake *fakeServer, id string) {
		t.Helper()
		fake = newFakeServer(t)
		fake.events = []string{event("DTSTART:20260611T080000Z", "DTEND:20260611T090000Z")}
		id = fetchOne(t, fake).ID
		fake.requests = nil
		fake.openEvents = []string{id}
		return fake, id
	}

	t.Run("not missing", func(t *testing.T) {
		fake, _ := prepare(t)
		fetchOne(t, fake)
		assert.Len(t, fake.requests, 3, "must not ask for later events")
	})
	t.Run("postponed", func(t *testing.T) {
		fake, id := prepare(t)
		fake.events = nil
		fake.later = []string{
			component("VEVENT", uidOther, "DTSTART:20260815T080000Z"),
			event("DTSTART:20260816T080000Z", "DTEND:20260816T090000Z"),
		}

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		require.Len(t, result.Tasks, 1, "other events are not in the period")
		assert.Equal(t, id, result.Tasks[0].ID)
		assert.Equal(t, "2026-08-16T09:00:00Z", result.Tasks[0].EndDate.Format(time.RFC3339))
		assert.False(t, result.Unverified)
		require.Len(t, fake.requests, 4)
		assert.Contains(t, fake.requests[3], `<C:time-range start="20260709T120000Z" end="20270710T120000Z"/>`)
	})
	t.Run("postponed and broken or private", func(t *testing.T) {
		for _, line := range []string{"hello", "CLASS:PRIVATE"} {
			fake, id := prepare(t)
			fake.events = nil
			fake.later = []string{event("DTSTART:20260816T080000Z", line)}

			result, err := fake.fetch(t, nil, "")

			require.NoError(t, err)
			assert.Empty(t, result.Tasks)
			assert.Equal(t, []string{id}, result.Kept)
		}
	})
	t.Run("deleted", func(t *testing.T) {
		fake, _ := prepare(t)
		fake.events = nil

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Empty(t, result.Tasks)
		assert.Empty(t, result.Kept)
		assert.False(t, result.Unverified)
	})
	t.Run("cancelled or over", func(t *testing.T) {
		for name, changed := range map[string]string{
			"cancelled":             event("DTSTART:20260611T080000Z", "STATUS:CANCELLED"),
			"moved into the past":   event("DTSTART:20260610T080000Z", "DTEND:20260610T090000Z"),
			"cancelled and private": event("DTSTART:20260611T080000Z", "STATUS:CANCELLED", "CLASS:PRIVATE"),
		} {
			t.Run(name, func(t *testing.T) {
				fake, id := prepare(t)
				fake.events = []string{changed}

				result, err := fake.fetch(t, nil, "")

				require.NoError(t, err)
				assert.Empty(t, result.Tasks)
				assert.Empty(t, result.Kept)
				assert.Equal(t, []string{id}, result.Finished)
				assert.Len(t, fake.requests, 3, "must not ask for later events")

				// Another event is missing, and it can't be found out why.
				fake.openEvents = append(fake.openEvents, "other")
				fake.laterStatus = http.StatusInternalServerError
				result, err = fake.fetch(t, nil, "")

				require.NoError(t, err)
				assert.Equal(t, []string{id}, result.Finished)
				assert.True(t, result.Unverified)
			})
		}
	})
	t.Run("postponed and cancelled", func(t *testing.T) {
		fake, id := prepare(t)
		fake.events = nil
		fake.later = []string{event("DTSTART:20260816T080000Z", "STATUS:CANCELLED")}

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Empty(t, result.Tasks)
		assert.Equal(t, []string{id}, result.Finished)
	})
	t.Run("ends before the search for later events starts", func(t *testing.T) {
		fake, _ := prepare(t)
		fake.events = nil
		// Servers also return events of the day before. They are not over.
		fake.later = []string{event("DTSTART:20260710T080000Z", "DTEND:20260710T090000Z")}

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Empty(t, result.Finished)
	})
	t.Run("later events can't be read", func(t *testing.T) {
		fake, _ := prepare(t)
		fake.events = []string{component("VEVENT", uidOther, "DTSTART:20260612T080000Z")}
		fake.laterStatus = http.StatusInternalServerError

		result, err := fake.fetch(t, nil, "")

		require.NoError(t, err)
		assert.Len(t, result.Tasks, 1)
		assert.True(t, result.Unverified)
	})
}

// Servers send all events of a series as one calendar, and files as a part of their event.
func TestFetch_Large(t *testing.T) {
	fake := newFakeServer(t)
	series := strings.Builder{}
	series.WriteString("BEGIN:VCALENDAR\r\n")
	for i := range 25 {
		date := testNow.AddDate(0, 0, i+1).Format(utcFormat)
		series.WriteString(strings.Join([]string{
			"BEGIN:VEVENT",
			"UID:series",
			"RECURRENCE-ID:" + date,
			"DTSTART:" + date,
			"DESCRIPTION:" + strings.Repeat("a", 50000),
			"END:VEVENT",
			"",
		}, "\r\n"))
	}
	series.WriteString("END:VCALENDAR\r\n")
	fake.events = []string{
		series.String(),
		event("DTSTART:20260611T080000Z", "ATTACH;ENCODING=BASE64;VALUE=BINARY:"+strings.Repeat("a", 2<<20)),
	}

	result, err := fake.fetch(t, nil, "")

	require.NoError(t, err)
	assert.Len(t, result.Tasks, 26)
	assert.Empty(t, result.Kept)
}

// The errors end up in the log of the server, which must not have anything from a calendar in it.
func TestReadErrors(t *testing.T) {
	reader := &itemReader{location: time.UTC}
	for name, lines := range map[string][]string{
		"start":    {"DTSTART:secret"},
		"end":      {"DTSTART:20260611T080000Z", "DTEND:secret"},
		"duration": {"DTSTART:20260611T080000Z", "DURATION:Psecret"},
		"line":     {"DTSTART:20260611T080000Z", "secret"},
	} {
		t.Run(name, func(t *testing.T) {
			items := readItems([]string{event(lines...)}, componentEvent)
			require.Len(t, items, 1)

			_, err := reader.eventTask(items[0])

			require.Error(t, err)
			assert.NotContains(t, strings.ToLower(err.Error()), "secret")
		})
	}
}

func TestFetch_Series(t *testing.T) {
	occurrence := func(id string, start string) string {
		return event("RECURRENCE-ID:"+id, "DTSTART:"+start)
	}
	fake := newFakeServer(t)
	fake.events = []string{
		occurrence("20260611T080000Z", "20260611T080000Z"),
		occurrence("20260612T080000Z", "20260612T080000Z"),
	}
	before, err := fake.fetch(t, nil, "")
	require.NoError(t, err)
	fake.events[1] = occurrence("20260612T080000Z", "20260612T100000Z")
	after, err := fake.fetch(t, nil, "")
	require.NoError(t, err)

	assert.NotEqual(t, before.Tasks[0].ID, before.Tasks[1].ID)
	assert.Equal(t, before.Tasks[1].ID, after.Tasks[1].ID)
	assert.NotEqual(t, before.Tasks[1].DueDate, after.Tasks[1].DueDate)
}

func TestFetch_Texts(t *testing.T) {
	fake := newFakeServer(t)
	fake.todos = []string{component("VTODO",
		"UID:"+strings.Repeat("long", 100),
		`SUMMARY:Milk\, eggs`,
		"LOCATION:Main St [5](https://evil.example)",
		"URL:https://example.com/item",
		`DESCRIPTION:Join https://meet.example.com/a_b?x=1&y=2.\nThen <b>talk</b>\n\n    # new`,
	)}

	task := fetchOne(t, fake)

	assert.Equal(t, "Milk, eggs", task.Title)
	assert.Equal(t, "https://example.com/item", task.URL)
	assert.LessOrEqual(t, len(task.ID), 250)
	html, err := richtext.MarkdownToHTML(task.Description)
	require.NoError(t, err)
	assert.Contains(t, html, `<p>Main St [5](<a href="https://evil.example">https://evil.example</a>)</p>`)
	assert.Contains(t, html, `<a href="https://example.com/item">`)
	assert.Contains(t, html, `<a href="https://meet.example.com/a_b?x=1&amp;y=2">https://meet.example.com/a_b?x=1&amp;y=2</a>.<br/>`)
	assert.Contains(t, html, `Then &lt;b&gt;talk&lt;/b&gt;</p>`)
	assert.Contains(t, html, `<p># new</p>`)

	t.Run("without a title or a safe link", func(t *testing.T) {
		fake.todos = []string{component("VTODO", "UID:1", "URL:javascript:alert(1)")}
		task := fetchOne(t, fake)
		assert.Equal(t, "CalDAV", task.Title)
		assert.Empty(t, task.URL)
		assert.Empty(t, task.Description)
	})
}

func TestValidateConfig(t *testing.T) {
	provider := newProvider(&http.Client{})
	validate := func(changes map[string]any) (map[string]any, error) {
		cfg := map[string]any{
			"url":          "https://dav.example.com/alice/work/",
			"username":     "alice",
			"import_tasks": true,
		}
		for key, value := range changes {
			cfg[key] = value
		}
		return cfg, provider.ValidateConfig(cfg, true)
	}
	assertInvalid := func(t *testing.T, err error, field string) {
		t.Helper()
		var invalid models.ValidationHTTPError
		require.ErrorAs(t, err, &invalid)
		assert.Equal(t, []string{field}, invalid.InvalidFields)
	}

	t.Run("normalizes", func(t *testing.T) {
		cfg, err := validate(map[string]any{
			"url":      " https://DAV.example.com/alice/Work%20stuff?#top ",
			"username": " alice ",
		})
		require.NoError(t, err)
		assert.Equal(t, map[string]any{
			"url":           "https://dav.example.com/alice/Work%20stuff/",
			"username":      "alice",
			"import_events": false,
			"import_tasks":  true,
			"days_ahead":    float64(30),
		}, cfg)

		again, err := validate(cfg)
		require.NoError(t, err)
		assert.Equal(t, cfg, again)
	})
	for name, address := range map[string]string{
		"empty":                "",
		"no url":               "dav.example.com/alice",
		"other scheme":         "file:///etc/passwd",
		"unencrypted":          "http://dav.example.com/alice",
		"credentials":          "https://alice:secret@dav.example.com/",
		"parameters":           "https://dav.example.com/?token=secret",
		"projects of Vikunja":  "https://Vikunja.example.com/dav/projects/1",
		"same with other port": "https://vikunja.example.com:8443/dav/projects/1",
		"same with a dot":      "https://vikunja.example.com./dav/projects/1",
		"same with a detour":   "https://vikunja.example.com/x/%2e%2e//dav/projects/1",
	} {
		t.Run("url: "+name, func(t *testing.T) {
			config.ServicePublicURL.Set("https://vikunja.example.com/")
			t.Cleanup(func() { config.ServicePublicURL.Set("") })
			_, err := validate(map[string]any{"url": address})
			assertInvalid(t, err, "config.url")
			assert.NotContains(t, err.Error(), "secret")
		})
	}
	t.Run("http in private networks", func(t *testing.T) {
		config.OutgoingRequestsAllowNonRoutableIPs.Set(true)
		t.Cleanup(func() { config.OutgoingRequestsAllowNonRoutableIPs.Set(false) })
		_, err := validate(map[string]any{"url": "http://radicale:5232/alice/work"})
		require.NoError(t, err)
	})
	for field, value := range map[string]any{
		"username":   "alice:secret",
		"days_ahead": 91,
	} {
		t.Run(field, func(t *testing.T) {
			_, err := validate(map[string]any{field: value})
			assertInvalid(t, err, "config."+field)
		})
	}
	t.Run("nothing to import", func(t *testing.T) {
		_, err := validate(map[string]any{"import_tasks": false})
		assertInvalid(t, err, "config.import_events")
	})
	t.Run("unknown setting", func(t *testing.T) {
		_, err := validate(map[string]any{"password": "secret"})
		assertInvalid(t, err, "config")
	})
	t.Run("no password", func(t *testing.T) {
		cfg, err := validate(nil)
		require.NoError(t, err)
		assertInvalid(t, provider.ValidateConfig(cfg, false), "credential")
	})
}
