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

package models

import (
	"context"
	"net/url"
	"slices"
	"strings"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/web"
)

// ListIntegrationCalendars returns all calendars of an account which can be imported.
func ListIntegrationCalendars(ctx context.Context, a web.Auth, accountID int64) ([]*IntegrationCalendar, error) {
	// The external service is contacted without a transaction.
	provider, access, err := openIntegrationAccount[IntegrationCalendarProvider](a, accountID, 0)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()
	calendars, err := provider.ListCalendars(ctx, access)
	if err != nil {
		return nil, integrationRequestError(accountID, err)
	}
	return calendars, saveCalendarServers(accountID, access.CalendarServers, calendars)
}

// saveCalendarServers remembers where the server has the calendars, for when one of them is imported. It can't be asked
// then, and the address of the calendar comes from the request.
func saveCalendarServers(accountID int64, known []string, calendars []*IntegrationCalendar) error {
	servers := []string{}
	for _, calendar := range calendars {
		address, err := url.Parse(calendar.URL)
		if err != nil {
			return err
		}
		servers = append(servers, IntegrationServerOf(address))
	}
	slices.Sort(servers)
	servers = slices.Compact(servers)
	if slices.Equal(servers, known) {
		return nil
	}

	s := db.NewSession()
	defer s.Close()
	_, err := s.ID(accountID).
		Cols("calendar_servers").
		NoAutoTime().
		Update(&IntegrationAccount{CalendarServers: servers})
	if err != nil {
		_ = s.Rollback()
		return err
	}
	return s.Commit()
}

// IntegrationServerOf returns the address without the path and the default port, to compare where two addresses are.
func IntegrationServerOf(address *url.URL) string {
	defaultPort := ":443"
	if address.Scheme == "http" {
		defaultPort = ":80"
	}
	return address.Scheme + "://" + strings.TrimSuffix(address.Host, defaultPort)
}
