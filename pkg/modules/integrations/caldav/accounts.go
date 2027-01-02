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
	"cmp"
	"context"
	"errors"
	"maps"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"

	"code.vikunja.io/api/pkg/models"

	"golang.org/x/net/idna"
	"golang.org/x/net/publicsuffix"
)

const (
	// What fits into the database.
	maxServerLength = 250

	// RFC 6764, section 5. It redirects to where the server has its calendars.
	wellKnownPath = "/.well-known/caldav"

	maxRedirects = 5
	// Almost everyone has one. The server decides how many there are, and each needs a request.
	maxCalendarHomes = 5
	// Enough for thousands of calendars. Users wait for the answer, so many of them can be read at once.
	maxListSize = 2 << 20
)

const accountPropfind = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><D:current-user-principal/><C:calendar-home-set/></D:prop>
</D:propfind>`

const calendarsPropfind = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><D:displayname/><D:resourcetype/><C:supported-calendar-component-set/></D:prop>
</D:propfind>`

// NormalizeServer returns the address where the search for calendars starts
func (*Provider) NormalizeServer(server string) (string, error) {
	server = strings.TrimSpace(server)
	if server != "" && !strings.Contains(server, "://") {
		server = "https://" + server
	}
	address, err := parseCalendarURL(server)
	if err == nil && len(address) > maxServerLength {
		err = errors.New("the address is too long")
	}
	if err != nil {
		return "", models.InvalidFieldErrorWithMessage([]string{"server"}, err.Error())
	}
	return address, nil
}

// ServerOf returns the server of the calendar without the path
func (*Provider) ServerOf(config map[string]any) (string, error) {
	parsed, err := parseSettings(config)
	if err != nil {
		return "", err
	}
	address, err := url.Parse(parsed.URL)
	if err != nil {
		return "", err
	}
	return models.IntegrationServerOf(address), nil
}

// ValidateUsername checks the username of an account
func (*Provider) ValidateUsername(username string) error {
	if !isValidUsername(username) {
		return models.InvalidFieldErrorWithMessage([]string{"username"}, invalidUsername)
	}
	return nil
}

// BelongsToAccount tells whether the calendar is on the server of the account and read by the same user
func (*Provider) BelongsToAccount(config map[string]any, access *models.IntegrationAccess) (bool, error) {
	parsed, err := parseSettings(config)
	if err != nil {
		return false, err
	}
	server, err := url.Parse(access.Server)
	if err != nil {
		return false, err
	}
	calendar, err := url.Parse(parsed.URL)
	if err != nil {
		return false, err
	}
	if parsed.Username != access.Username || !mayGetPassword(server, calendar) {
		return false, nil
	}
	// Other hosts of the domain can belong to someone else, so the server has to name them first.
	return isSameHost(server, calendar) || slices.Contains(access.CalendarServers, models.IntegrationServerOf(calendar)), nil
}

// ListCalendars returns all calendars of the user which can contain events or tasks
func (p *Provider) ListCalendars(ctx context.Context, access *models.IntegrationAccess) ([]*models.IntegrationCalendar, error) {
	server, err := url.Parse(access.Server)
	if err == nil {
		// Could be saved when other addresses were allowed.
		err = checkAddress(server)
	}
	if err != nil {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorHostNotAllowed,
			Err:  err,
		}
	}
	d := &discovery{
		client: &calendarClient{
			http:     p.client,
			username: access.Username,
			password: access.Credential,
		},
		server: server,
	}

	homes, err := d.findHomes(ctx)
	if err != nil {
		return nil, err
	}
	found := map[string]*models.IntegrationCalendar{}
	for _, home := range homes {
		if err := d.readHome(ctx, home, found); err != nil {
			return nil, err
		}
	}
	calendars := slices.AppendSeq([]*models.IntegrationCalendar{}, maps.Values(found))
	slices.SortFunc(calendars, func(a, b *models.IntegrationCalendar) int {
		return cmp.Or(
			strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title)),
			strings.Compare(a.URL, b.URL),
		)
	})
	return calendars, nil
}

// discovery looks for the calendars of a user like RFC 6764 describes it. The server tells where to go next, so every
// address has to go through resolve before it gets the password.
type discovery struct {
	client *calendarClient
	server *url.URL
}

// findHomes returns the folders with the calendars of the user.
func (d *discovery) findHomes(ctx context.Context) ([]*url.URL, error) {
	// Most users only know the address of the server, which often has a web page there.
	for _, start := range []*url.URL{d.server, d.server.ResolveReference(&url.URL{Path: wellKnownPath})} {
		homes, principal, err := d.readAccount(ctx, start)
		if err == nil && len(homes) == 0 && principal != nil {
			homes, _, err = d.readAccount(ctx, principal)
		}
		if err != nil && !isNotFound(err) {
			return nil, err
		}
		if len(homes) > 0 {
			return homes[:min(len(homes), maxCalendarHomes)], nil
		}
	}
	return nil, notFound("the server does not tell where the calendars are")
}

func (d *discovery) readAccount(ctx context.Context, target *url.URL) (homes []*url.URL, principal *url.URL, err error) {
	responses, base, err := d.propfind(ctx, target, "0", accountPropfind)
	if err != nil {
		return nil, nil, err
	}
	for _, response := range responses {
		for _, propstat := range response.Propstats {
			if statusCode(propstat.Status) != http.StatusOK {
				continue
			}
			for _, href := range propstat.Prop.CalendarHomes.Hrefs {
				if home := d.resolve(base, href); home != nil {
					homes = append(homes, home)
				}
			}
			if principal == nil {
				principal = d.resolve(base, propstat.Prop.Principal.Href)
			}
		}
	}
	return homes, principal, nil
}

func (d *discovery) readHome(ctx context.Context, home *url.URL, found map[string]*models.IntegrationCalendar) error {
	responses, base, err := d.propfind(ctx, home, "1", calendarsPropfind)
	if err != nil {
		return err
	}
	for _, response := range responses {
		address := d.resolve(base, response.Href)
		if address == nil || !isSameHost(base, address) {
			continue
		}
		// The same form as in the settings of an integration, so they can be compared.
		calendarURL, err := parseCalendarURL(address.String())
		if err != nil {
			continue
		}
		for _, propstat := range response.Propstats {
			components := propstat.components()
			calendar := &models.IntegrationCalendar{
				URL:            calendarURL,
				Title:          cmp.Or(strings.TrimSpace(propstat.Prop.DisplayName), path.Base(address.Path)),
				SupportsEvents: slices.Contains(components, componentEvent),
				SupportsTasks:  slices.Contains(components, componentTask),
			}
			if calendar.SupportsEvents || calendar.SupportsTasks {
				found[calendarURL] = calendar
			}
		}
	}
	return nil
}

// propfind follows redirects to addresses which may get the password. It also returns which address answered.
func (d *discovery) propfind(ctx context.Context, target *url.URL, depth string, body string) ([]davResponse, *url.URL, error) {
	for range maxRedirects {
		resp, err := d.client.send(ctx, methodPropfind, target.String(), depth, body)
		if err != nil {
			return nil, nil, err
		}
		next := d.redirectTarget(target, resp)
		if next == nil {
			defer resp.Body.Close()
			responses, err := readResponse(methodPropfind, resp, maxListSize)
			return responses, target, err
		}
		resp.Body.Close()
		target = next
	}
	return nil, nil, notFound("the server redirects too often")
}

func (d *discovery) redirectTarget(from *url.URL, resp *http.Response) *url.URL {
	switch resp.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		return d.resolve(from, resp.Header.Get("Location"))
	default:
		return nil
	}
}

// resolve returns nil if there is no address or it must not get the password.
func (d *discovery) resolve(base *url.URL, href string) *url.URL {
	href = strings.TrimSpace(href)
	if href == "" {
		return nil
	}
	target, err := base.Parse(href)
	if err != nil || checkAddress(target) != nil || !mayGetPassword(d.server, target) {
		return nil
	}
	if target.Port() == defaultPort(target) {
		// iCloud adds it. Without it, the address is the same as one entered by a user.
		target.Host = strings.TrimSuffix(target.Host, ":"+target.Port())
	}
	return target
}

// mayGetPassword tells whether the address is on the server the user entered. Some providers like iCloud have the
// calendars on another host of the same domain, which is only trusted with https.
func mayGetPassword(server *url.URL, address *url.URL) bool {
	if server.Scheme != address.Scheme {
		return false
	}
	return isSameHost(server, address) ||
		server.Scheme == "https" &&
			portOf(server) == defaultPort(server) &&
			portOf(address) == defaultPort(address) &&
			isSameDomain(hostname(server), hostname(address))
}

func isSameHost(a *url.URL, b *url.URL) bool {
	return hostname(a) == hostname(b) && portOf(a) == portOf(b)
}

// isSameDomain compares the part which was registered, so it is false for two customers of a hoster and for ip addresses.
func isSameDomain(a string, b string) bool {
	domainA, err := publicsuffix.EffectiveTLDPlusOne(a)
	if err != nil {
		return false
	}
	domainB, err := publicsuffix.EffectiveTLDPlusOne(b)
	return err == nil && domainA == domainB
}

// hostname returns the host in the form requests are sent to.
func hostname(address *url.URL) string {
	host := strings.ToLower(strings.TrimSuffix(address.Hostname(), "."))
	if ascii, err := idna.Lookup.ToASCII(host); err == nil {
		return ascii
	}
	return host
}

func portOf(address *url.URL) string {
	return cmp.Or(address.Port(), defaultPort(address))
}

func defaultPort(address *url.URL) string {
	if address.Scheme == "http" {
		return "80"
	}
	return "443"
}

func isNotFound(err error) bool {
	var fetchErr *models.IntegrationFetchError
	return errors.As(err, &fetchErr) && fetchErr.Code == models.IntegrationErrorNotFound
}
