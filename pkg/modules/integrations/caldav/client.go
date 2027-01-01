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
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/version"

	"code.dny.dev/ssrf"
)

const (
	componentEvent = "VEVENT"
	componentTask  = "VTODO"

	methodPropfind  = "PROPFIND"
	maxResponseSize = 20 << 20
	utcFormat       = "20060102T150405Z"
)

const calendarPropfind = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><D:resourcetype/><C:supported-calendar-component-set/></D:prop>
</D:propfind>`

// The server turns recurring events into single ones (RFC 4791, section 9.6.5).
const eventsReport = `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><C:calendar-data><C:expand start="%[1]s" end="%[2]s"/></C:calendar-data></D:prop>
<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT">
<C:time-range start="%[1]s" end="%[2]s"/>
</C:comp-filter></C:comp-filter></C:filter>
</C:calendar-query>`

const tasksReport = `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
<D:prop><C:calendar-data/></D:prop>
<C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VTODO">
<C:prop-filter name="COMPLETED"><C:is-not-defined/></C:prop-filter>
</C:comp-filter></C:comp-filter></C:filter>
</C:calendar-query>`

type multistatus struct {
	XMLName   xml.Name      `xml:"DAV: multistatus"`
	Responses []davResponse `xml:"DAV: response"`
}

type davResponse struct {
	Href string `xml:"DAV: href"`
	// Only set when it applies to the whole item.
	Status    string        `xml:"DAV: status"`
	Propstats []davPropstat `xml:"DAV: propstat"`
}

type davPropstat struct {
	Status string `xml:"DAV: status"`
	Prop   struct {
		DisplayName string `xml:"DAV: displayname"`
		Principal   struct {
			Href string `xml:"DAV: href"`
		} `xml:"DAV: current-user-principal"`
		CalendarHomes struct {
			Hrefs []string `xml:"DAV: href"`
		} `xml:"urn:ietf:params:xml:ns:caldav calendar-home-set"`
		ResourceType struct {
			Calendar *struct{} `xml:"urn:ietf:params:xml:ns:caldav calendar"`
		} `xml:"DAV: resourcetype"`
		Components []struct {
			Name string `xml:"name,attr"`
		} `xml:"urn:ietf:params:xml:ns:caldav supported-calendar-component-set>comp"`
		CalendarData string `xml:"urn:ietf:params:xml:ns:caldav calendar-data"`
	} `xml:"DAV: prop"`
}

// components returns what the calendar can contain, or nothing if it is not a calendar.
func (p *davPropstat) components() []string {
	if statusCode(p.Status) != http.StatusOK || p.Prop.ResourceType.Calendar == nil {
		return nil
	}
	components := []string{}
	for _, component := range p.Prop.Components {
		components = append(components, strings.ToUpper(component.Name))
	}
	if len(components) == 0 {
		// Without the property, a calendar takes everything (RFC 4791, section 5.2.3).
		return []string{componentEvent, componentTask}
	}
	return components
}

// statusCode reads a status line like "HTTP/1.1 200 OK".
func statusCode(line string) int {
	fields := strings.Fields(line)
	if len(fields) < 2 {
		return 0
	}
	code, err := strconv.Atoi(fields[1])
	if err != nil {
		return 0
	}
	return code
}

type calendarClient struct {
	http     *http.Client
	url      string
	username string
	password string
}

// supportedComponents makes sure the address belongs to a calendar. Servers answer queries for other folders with
// an empty list, which would complete all tasks.
func (c *calendarClient) supportedComponents(ctx context.Context) ([]string, error) {
	responses, err := c.request(ctx, methodPropfind, "0", calendarPropfind)
	if err != nil {
		return nil, err
	}
	for _, response := range responses {
		for _, propstat := range response.Propstats {
			if components := propstat.components(); components != nil {
				return components, nil
			}
		}
	}
	return nil, notFound("the address does not belong to a calendar")
}

func (c *calendarClient) events(ctx context.Context, from time.Time, to time.Time) ([]string, error) {
	return c.calendarData(ctx, fmt.Sprintf(eventsReport, from.UTC().Format(utcFormat), to.UTC().Format(utcFormat)))
}

func (c *calendarClient) tasks(ctx context.Context) ([]string, error) {
	return c.calendarData(ctx, tasksReport)
}

func (c *calendarClient) calendarData(ctx context.Context, report string) ([]string, error) {
	responses, err := c.request(ctx, "REPORT", "1", report)
	if err != nil {
		return nil, err
	}

	data := make([]string, 0, len(responses))
	for _, response := range responses {
		if statusCode(response.Status) == http.StatusNotFound {
			// Deleted while the server put the list together.
			continue
		}
		found := slices.IndexFunc(response.Propstats, func(propstat davPropstat) bool {
			return statusCode(propstat.Status) == http.StatusOK && propstat.Prop.CalendarData != ""
		})
		if found == -1 {
			// Also how servers say that they left something out (507). An incomplete list would complete tasks.
			return nil, unavailable(fmt.Errorf("the server did not return all items, status %d", statusCode(response.Status)))
		}
		data = append(data, response.Propstats[found].Prop.CalendarData)
	}
	return data, nil
}

func (c *calendarClient) request(ctx context.Context, method string, depth string, body string) ([]davResponse, error) {
	resp, err := c.send(ctx, method, c.url, depth, body)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	return readResponse(method, resp, maxResponseSize)
}

func (c *calendarClient) send(ctx context.Context, method string, target string, depth string, body string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, target, strings.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(c.username, c.password)
	req.Header.Set("Content-Type", "application/xml; charset=utf-8")
	req.Header.Set("Depth", depth)
	req.Header.Set("User-Agent", "Vikunja/"+version.Version)

	resp, err := c.http.Do(req) //nolint:gosec // the client blocks private addresses unless the admin allowed them
	if errors.Is(err, ssrf.ErrProhibitedIP) {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorHostNotAllowed,
			Err:  err,
		}
	}
	if err != nil {
		return nil, unavailable(err)
	}
	return resp, nil
}

func readResponse(method string, resp *http.Response, maxSize int64) ([]davResponse, error) {
	if resp.StatusCode != http.StatusMultiStatus {
		return nil, responseError(method, resp)
	}

	result := &multistatus{}
	if err := xml.NewDecoder(io.LimitReader(resp.Body, maxSize)).Decode(result); err != nil {
		return nil, unavailable(fmt.Errorf("could not read the response: %w", err))
	}
	return result.Responses, nil
}

func notFound(message string) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorNotFound,
		Err:  errors.New(message),
	}
}

func unavailable(err error) error {
	return &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  err,
	}
}

// authSchemes leaves out the parameters. The error is logged, and a server could send the password back in them.
func authSchemes(header http.Header) []string {
	schemes := []string{}
	for _, challenge := range header.Values("WWW-Authenticate") {
		scheme, _, _ := strings.Cut(challenge, " ")
		schemes = append(schemes, scheme)
	}
	return schemes
}

func responseError(method string, resp *http.Response) error {
	fetchErr := &models.IntegrationFetchError{
		Code: models.IntegrationErrorUnavailable,
		Err:  fmt.Errorf("the server answered %s with status %d", method, resp.StatusCode),
	}
	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		fetchErr.Code = models.IntegrationErrorAuth
		// Tells the admin when a server only supports something else than basic auth.
		fetchErr.Err = fmt.Errorf("%w, it accepts %q", fetchErr.Err, authSchemes(resp.Header))
	case resp.StatusCode == http.StatusTooManyRequests:
		fetchErr.Code = models.IntegrationErrorRateLimited
		if seconds, err := strconv.Atoi(resp.Header.Get("Retry-After")); err == nil {
			fetchErr.RetryAt = time.Now().Add(time.Duration(seconds) * time.Second)
		}
	case resp.StatusCode < http.StatusInternalServerError || resp.StatusCode == http.StatusNotImplemented:
		// Web pages answer with 200, 405, 501 or a redirect to their login.
		fetchErr.Code = models.IntegrationErrorNotFound
	}
	return fetchErr
}
