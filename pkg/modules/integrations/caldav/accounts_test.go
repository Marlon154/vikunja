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
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeHosts answers for every host, so a request which should not be made is noticed. The keys are host and path.
type fakeHosts struct {
	provider *Provider
	// Either a status, a redirect like "301 /path", or the responses of a multistatus.
	answers  map[string]string
	requests []string
}

func newFakeHosts(t *testing.T, answers map[string]string) *fakeHosts {
	t.Helper()
	fake := &fakeHosts{answers: answers}
	server := httptest.NewTLSServer(fake)
	t.Cleanup(server.Close)

	client := server.Client()
	transport := client.Transport.(*http.Transport).Clone()
	// The certificate is only for this name.
	transport.TLSClientConfig.ServerName = "example.com"
	transport.DialContext = func(ctx context.Context, network string, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	}
	client.Transport = transport
	fake.provider = newProvider(client)
	return fake
}

func (f *fakeHosts) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	address := strings.TrimSuffix(r.Host, ":443") + r.URL.Path
	f.requests = append(f.requests, r.Method+" "+r.Header.Get("Depth")+" "+address)
	if username, password, _ := r.BasicAuth(); username != "alice" || password != "secret" {
		w.Header().Set("WWW-Authenticate", `Basic realm="`+password+`"`)
		w.WriteHeader(http.StatusUnauthorized)
		return
	}

	answer, exists := f.answers[address]
	status, target, isRedirect := strings.Cut(answer, " ")
	switch {
	case !exists:
		w.WriteHeader(http.StatusNotFound)
	case strings.HasPrefix(answer, "<"):
		w.WriteHeader(http.StatusMultiStatus)
		_, _ = io.WriteString(w, `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">`+answer+`</D:multistatus>`)
	case isRedirect:
		w.Header().Set("Location", target)
		w.WriteHeader(map[string]int{
			"301": http.StatusMovedPermanently,
			"302": http.StatusFound,
			"308": http.StatusPermanentRedirect,
		}[status])
	default:
		w.WriteHeader(map[string]int{
			"200": http.StatusOK,
			"405": http.StatusMethodNotAllowed,
			"501": http.StatusNotImplemented,
			"502": http.StatusBadGateway,
		}[status])
	}
}

func (f *fakeHosts) list(server string) ([]*models.IntegrationCalendar, error) {
	return f.provider.ListCalendars(context.Background(), &models.IntegrationAccess{
		Server:     server,
		Username:   "alice",
		Credential: "secret",
	})
}

func (f *fakeHosts) assertOnlyAsked(t *testing.T, hosts ...string) {
	t.Helper()
	for _, request := range f.requests {
		host, _, _ := strings.Cut(strings.Fields(request)[2], "/")
		assert.Contains(t, hosts, host)
	}
}

func davAnswer(href string, props string) string {
	return `<D:response><D:href>` + href + `</D:href><D:propstat><D:prop>` + props +
		`</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>` +
		`<D:propstat><D:prop><D:getetag/></D:prop><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat></D:response>`
}

func principalAnswer(href string) string {
	return davAnswer("/", `<D:current-user-principal><D:href>`+href+`</D:href></D:current-user-principal>`)
}

func homeAnswer(hrefs ...string) string {
	props := `<C:calendar-home-set>`
	for _, href := range hrefs {
		props += `<D:href>` + href + `</D:href>`
	}
	return davAnswer("/", props+`</C:calendar-home-set>`)
}

func calendarAnswer(href string, name string, components ...string) string {
	props := `<D:displayname>` + name + `</D:displayname><D:resourcetype><D:collection/><C:calendar/></D:resourcetype>`
	if len(components) > 0 {
		props += `<C:supported-calendar-component-set>`
		for _, component := range components {
			props += `<C:comp name="` + component + `"/>`
		}
		props += `</C:supported-calendar-component-set>`
	}
	return davAnswer(href, props)
}

func TestProvider_ListCalendars(t *testing.T) {
	t.Run("like Nextcloud", func(t *testing.T) {
		const home = "/remote.php/dav/calendars/alice/"
		fake := newFakeHosts(t, map[string]string{
			"cloud.example.com/":                                       "405",
			"cloud.example.com/.well-known/caldav":                     "301 /remote.php/dav/",
			"cloud.example.com/remote.php/dav/":                        principalAnswer("/remote.php/dav/principals/users/alice/"),
			"cloud.example.com/remote.php/dav/principals/users/alice/": homeAnswer(home),
			"cloud.example.com" + home: davAnswer(home, `<D:resourcetype><D:collection/></D:resourcetype>`) +
				davAnswer(home+"inbox/", `<D:resourcetype><D:collection/><C:schedule-inbox/></D:resourcetype>`) +
				calendarAnswer(home+"work/", "Work", "VEVENT", "VTODO") +
				calendarAnswer(home+"deck%20board", "", "VTODO") +
				calendarAnswer(home+"birthdays/", "birthdays", "VEVENT") +
				calendarAnswer(home+"everything/", "Everything") +
				calendarAnswer(home+"journal/", "Journal", "VJOURNAL"),
		})

		calendars, err := fake.list("https://cloud.example.com/")

		require.NoError(t, err)
		assert.Equal(t, []*models.IntegrationCalendar{
			{
				URL:            "https://cloud.example.com" + home + "birthdays/",
				Title:          "birthdays",
				SupportsEvents: true,
			},
			{
				URL:           "https://cloud.example.com" + home + "deck%20board/",
				Title:         "deck board",
				SupportsTasks: true,
			},
			{
				URL:            "https://cloud.example.com" + home + "everything/",
				Title:          "Everything",
				SupportsEvents: true,
				SupportsTasks:  true,
			},
			{
				URL:            "https://cloud.example.com" + home + "work/",
				Title:          "Work",
				SupportsEvents: true,
				SupportsTasks:  true,
			},
		}, calendars)
		assert.Equal(t, []string{
			"PROPFIND 0 cloud.example.com/",
			"PROPFIND 0 cloud.example.com/.well-known/caldav",
			"PROPFIND 0 cloud.example.com/remote.php/dav/",
			"PROPFIND 0 cloud.example.com/remote.php/dav/principals/users/alice/",
			"PROPFIND 1 cloud.example.com" + home,
		}, fake.requests)
	})
	t.Run("like iCloud", func(t *testing.T) {
		fake := newFakeHosts(t, map[string]string{
			"caldav.example.com/":               principalAnswer("/123/principal/"),
			"caldav.example.com/123/principal/": homeAnswer("https://p34-caldav.example.com:443/123/calendars/"),
			"p34-caldav.example.com/123/calendars/": calendarAnswer("/123/calendars/home/", "Home", "VEVENT") +
				calendarAnswer("https://p34-caldav.example.com:443/123/calendars/work/", "Work", "VEVENT"),
		})

		calendars, err := fake.list("https://caldav.example.com/")

		require.NoError(t, err)
		require.Len(t, calendars, 2)
		assert.Equal(t, "https://p34-caldav.example.com/123/calendars/home/", calendars[0].URL)
		assert.Equal(t, "https://p34-caldav.example.com/123/calendars/work/", calendars[1].URL)
	})
	t.Run("address of the principal", func(t *testing.T) {
		fake := newFakeHosts(t, map[string]string{
			"dav.example.com/alice/":           homeAnswer(" /alice/calendars/ ", "/shared/"),
			"dav.example.com/alice/calendars/": calendarAnswer("/alice/calendars/work/", "Work"),
			"dav.example.com/shared/":          calendarAnswer("/shared/team/", "Team"),
		})

		calendars, err := fake.list("https://dav.example.com/alice/")

		require.NoError(t, err)
		assert.Len(t, calendars, 2)
	})
	t.Run("no calendars", func(t *testing.T) {
		fake := newFakeHosts(t, map[string]string{
			"dav.example.com/":      homeAnswer("/home/"),
			"dav.example.com/home/": davAnswer("/home/", `<D:resourcetype><D:collection/></D:resourcetype>`),
		})

		calendars, err := fake.list("https://dav.example.com/")

		require.NoError(t, err)
		assert.NotNil(t, calendars)
		assert.Empty(t, calendars)
	})
	t.Run("projects of this instance", func(t *testing.T) {
		config.ServicePublicURL.Set("https://vikunja.example.com/")
		t.Cleanup(func() { config.ServicePublicURL.Set("") })
		fake := newFakeHosts(t, map[string]string{
			"vikunja.example.com/.well-known/caldav": "301 /dav/",
			"vikunja.example.com/dav/":               homeAnswer("/dav/projects/"),
			"vikunja.example.com/dav/projects/":      calendarAnswer("/dav/projects/1/", "Inbox"),
		})

		_, err := fake.list("https://vikunja.example.com/")

		assertFetchError(t, err, models.IntegrationErrorNotFound)
		assert.Len(t, fake.requests, 2)
	})
}

func TestProvider_ListCalendars_KeepsPassword(t *testing.T) {
	// The server answers with these addresses, and none of them may be asked for anything.
	for name, target := range map[string]string{
		"another domain":       "https://evil.test/home/",
		"similar domain":       "https://evilexample.com/home/",
		"domain as a prefix":   "https://dav.example.com.evil.test/home/",
		"without a scheme":     "//evil.test/home/",
		"no encryption":        "http://dav.example.com/home/",
		"another port":         "https://dav.example.com:8443/home/",
		"subdomain and a port": "https://other.example.com:8443/home/",
		"ip address":           "https://127.0.0.1/home/",
		"username in the url":  "https://dav.example.com@evil.test/home/",
		"another protocol":     "file:///etc/passwd",
	} {
		for source, answers := range map[string]map[string]string{
			"home":      {"dav.example.com/": homeAnswer(target)},
			"principal": {"dav.example.com/": principalAnswer(target)},
			"redirect":  {"dav.example.com/": "308 " + target},
			"well-known": {
				"dav.example.com/":                   "405",
				"dav.example.com/.well-known/caldav": "302 " + target,
			},
		} {
			t.Run(name+" from "+source, func(t *testing.T) {
				fake := newFakeHosts(t, answers)

				_, err := fake.list("https://dav.example.com/")

				assertFetchError(t, err, models.IntegrationErrorNotFound)
				assert.Equal(t, []string{
					"PROPFIND 0 dav.example.com/",
					"PROPFIND 0 dav.example.com/.well-known/caldav",
				}, fake.requests)
			})
		}
		t.Run(name+" from calendar", func(t *testing.T) {
			fake := newFakeHosts(t, map[string]string{
				"dav.example.com/":      homeAnswer("/home/"),
				"dav.example.com/home/": calendarAnswer(target, "Evil") + calendarAnswer("/home/work/", "Work"),
			})

			calendars, err := fake.list("https://dav.example.com/")

			require.NoError(t, err)
			require.Len(t, calendars, 1)
			assert.Equal(t, "Work", calendars[0].Title)
		})
	}

	t.Run("another customer of the same hoster", func(t *testing.T) {
		fake := newFakeHosts(t, map[string]string{
			"alice.github.io/": homeAnswer("https://evil.github.io/home/"),
		})
		_, err := fake.list("https://alice.github.io/")
		assertFetchError(t, err, models.IntegrationErrorNotFound)
		fake.assertOnlyAsked(t, "alice.github.io")
	})
}

func TestProvider_ListCalendars_Errors(t *testing.T) {
	t.Run("wrong password", func(t *testing.T) {
		fake := newFakeHosts(t, nil)
		_, err := fake.provider.ListCalendars(context.Background(), &models.IntegrationAccess{
			Server:     "https://dav.example.com/",
			Username:   "bob",
			Credential: "secret",
		})
		assertFetchError(t, err, models.IntegrationErrorAuth)
		assert.Len(t, fake.requests, 1, "servers block users after too many attempts")
	})
	t.Run("redirects in a circle", func(t *testing.T) {
		fake := newFakeHosts(t, map[string]string{
			"dav.example.com/":  "302 /a",
			"dav.example.com/a": "302 /",
		})
		_, err := fake.list("https://dav.example.com/")
		assertFetchError(t, err, models.IntegrationErrorNotFound)
		assert.LessOrEqual(t, len(fake.requests), maxRedirects+1)
	})
	t.Run("too many homes", func(t *testing.T) {
		hrefs := []string{}
		for range 100 {
			hrefs = append(hrefs, "/home/")
		}
		fake := newFakeHosts(t, map[string]string{
			"dav.example.com/":      homeAnswer(hrefs...),
			"dav.example.com/home/": calendarAnswer("/home/work/", "Work"),
		})
		calendars, err := fake.list("https://dav.example.com/")
		require.NoError(t, err)
		assert.Len(t, calendars, 1)
		assert.Len(t, fake.requests, 1+maxCalendarHomes)
	})
	for name, tt := range map[string]struct {
		answers map[string]string
		code    models.IntegrationSyncError
	}{
		"nothing there": {
			code: models.IntegrationErrorNotFound,
		},
		"web page": {
			answers: map[string]string{
				"dav.example.com/":                   "501",
				"dav.example.com/.well-known/caldav": "200",
			},
			code: models.IntegrationErrorNotFound,
		},
		"server error": {
			answers: map[string]string{"dav.example.com/": "502"},
			code:    models.IntegrationErrorUnavailable,
		},
		"calendars can't be read": {
			answers: map[string]string{
				"dav.example.com/":      homeAnswer("/home/"),
				"dav.example.com/home/": "502",
			},
			code: models.IntegrationErrorUnavailable,
		},
		"endless list": {
			answers: map[string]string{
				"dav.example.com/":      homeAnswer("/home/"),
				"dav.example.com/home/": calendarAnswer("/home/work/", strings.Repeat("a", maxListSize)),
			},
			code: models.IntegrationErrorUnavailable,
		},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := newFakeHosts(t, tt.answers).list("https://dav.example.com/")
			assertFetchError(t, err, tt.code)
		})
	}
	t.Run("private address", func(t *testing.T) {
		_, err := NewProvider().ListCalendars(context.Background(), &models.IntegrationAccess{
			Server:     "https://127.0.0.1:1/",
			Username:   "alice",
			Credential: "secret",
		})
		assertFetchError(t, err, models.IntegrationErrorHostNotAllowed)
	})
}

func TestProvider_NormalizeServer(t *testing.T) {
	provider := NewProvider()

	for server, expected := range map[string]string{
		"cloud.example.com":                    "https://cloud.example.com/",
		"https://Cloud.example.com":            "https://cloud.example.com/",
		"https://dav.example.com:8443/caldav/": "https://dav.example.com:8443/caldav/",
	} {
		normalized, err := provider.NormalizeServer(" " + server + " ")
		require.NoError(t, err, server)
		assert.Equal(t, expected, normalized)
	}
	for _, server := range []string{
		"",
		"http://cloud.example.com",
		"ftp://cloud.example.com",
		"https://alice:secret@cloud.example.com",
		"https://cloud.example.com/?token=secret",
		"https://cloud.example.com/" + strings.Repeat("a", maxServerLength),
	} {
		_, err := provider.NormalizeServer(server)
		var validationErr models.ValidationHTTPError
		require.ErrorAs(t, err, &validationErr, server)
		assert.Equal(t, []string{"server"}, validationErr.InvalidFields)
	}
}

func TestProvider_ValidateUsername(t *testing.T) {
	require.NoError(t, NewProvider().ValidateUsername("alice@example.com"))
	for _, username := range []string{"", "alice:secret"} {
		var validationErr models.ValidationHTTPError
		require.ErrorAs(t, NewProvider().ValidateUsername(username), &validationErr)
		assert.Equal(t, []string{"username"}, validationErr.InvalidFields)
	}
}

func TestProvider_BelongsToAccount(t *testing.T) {
	for name, tt := range map[string]struct {
		server   string
		calendar string
		username string
		found    []string
		belongs  bool
	}{
		"same server": {
			server:   "https://cloud.example.com/remote.php/dav/",
			calendar: "https://Cloud.example.com/remote.php/dav/calendars/alice/work/",
			username: "alice",
			belongs:  true,
		},
		"default port": {
			server:   "https://cloud.example.com/",
			calendar: "https://cloud.example.com:443/work/",
			username: "alice",
			belongs:  true,
		},
		"another host of the domain with calendars": {
			server:   "https://caldav.icloud.com/",
			calendar: "https://p34-caldav.icloud.com/123/calendars/work/",
			username: "alice",
			found:    []string{"https://p34-caldav.icloud.com"},
			belongs:  true,
		},
		"another host of the domain": {
			server:   "https://cloud.example.com/",
			calendar: "https://people.example.com/~mallory/work/",
			username: "alice",
			found:    []string{"https://calendar.example.com"},
		},
		"another user": {
			server:   "https://cloud.example.com/",
			calendar: "https://cloud.example.com/work/",
			username: "bob",
		},
		"another server": {
			server:   "https://cloud.example.com/",
			calendar: "https://evil.test/work/",
			username: "alice",
			found:    []string{"https://evil.test"},
		},
		"another port": {
			server:   "https://cloud.example.com/",
			calendar: "https://cloud.example.com:8443/work/",
			username: "alice",
		},
		"another ip address": {
			server:   "https://192.0.2.10/",
			calendar: "https://198.51.2.10/work/",
			username: "alice",
		},
	} {
		t.Run(name, func(t *testing.T) {
			belongs, err := NewProvider().BelongsToAccount(map[string]any{
				"url":          tt.calendar,
				"username":     tt.username,
				"import_tasks": true,
			}, &models.IntegrationAccess{
				Server:          tt.server,
				Username:        "alice",
				CalendarServers: tt.found,
			})
			require.NoError(t, err)
			assert.Equal(t, tt.belongs, belongs)
		})
	}
}

func TestProvider_ServerOf(t *testing.T) {
	for calendar, server := range map[string]string{
		"https://Cloud.example.com:443/alice/work": "https://cloud.example.com",
		"https://cloud.example.com:8443/alice/":    "https://cloud.example.com:8443",
	} {
		result, err := NewProvider().ServerOf(map[string]any{
			"url":          calendar,
			"username":     "alice",
			"import_tasks": true,
		})
		require.NoError(t, err)
		assert.Equal(t, server, result)
	}
	_, err := NewProvider().ServerOf(map[string]any{"url": "http://cloud.example.com/alice/"})
	require.Error(t, err)
}
