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
	"errors"
	"net/url"
	"path"
	"strings"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"
)

const (
	defaultDaysAhead = 30
	maxDaysAhead     = 90

	invalidUsername = "The username must not be empty or contain a colon."
)

type settings struct {
	// The address of a single calendar, not of the server.
	URL          string `json:"url"`
	Username     string `json:"username"`
	ImportEvents bool   `json:"import_events"`
	ImportTasks  bool   `json:"import_tasks"`
	// Only for events. Tasks are imported whenever they are due.
	DaysAhead int `json:"days_ahead"`
	// Everyone with access to the project sees what is imported.
	IncludePrivate bool `json:"include_private,omitempty"`
}

func parseSettings(raw map[string]any) (*settings, error) {
	parsed := &settings{}
	if err := models.DecodeIntegrationConfig(raw, parsed); err != nil {
		return nil, err
	}

	address, err := parseCalendarURL(parsed.URL)
	if err != nil {
		return nil, models.InvalidFieldErrorWithMessage([]string{"config.url"}, err.Error())
	}
	parsed.URL = address

	parsed.Username = strings.TrimSpace(parsed.Username)
	if !isValidUsername(parsed.Username) {
		return nil, models.InvalidFieldErrorWithMessage([]string{"config.username"}, invalidUsername)
	}
	if !parsed.ImportEvents && !parsed.ImportTasks {
		return nil, models.InvalidFieldErrorWithMessage([]string{"config.import_events"}, "Events, tasks or both must be imported.")
	}
	if parsed.DaysAhead == 0 {
		parsed.DaysAhead = defaultDaysAhead
	}
	if parsed.DaysAhead < 1 || parsed.DaysAhead > maxDaysAhead {
		return nil, models.InvalidFieldErrorWithMessage([]string{"config.days_ahead"}, "The number of days must be between 1 and 90.")
	}
	return parsed, nil
}

// Basic auth separates the username from the password with a colon.
func isValidUsername(username string) bool {
	return username != "" && !strings.Contains(username, ":")
}

func parseCalendarURL(value string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(value))
	if err != nil {
		return "", errors.New("the calendar address must be a full url")
	}
	if err := checkAddress(parsed); err != nil {
		return "", err
	}
	// Some servers redirect without it, which is not followed.
	return strings.TrimRight(parsed.String(), "/") + "/", nil
}

// checkAddress makes sure that the password may be sent to the address, and removes what makes no difference from it.
func checkAddress(parsed *url.URL) error {
	if parsed.Hostname() == "" {
		return errors.New("the calendar address must be a full url")
	}
	switch {
	case parsed.Scheme == "https":
	case parsed.Scheme == "http" && config.OutgoingRequestsAllowNonRoutableIPs.GetBool():
		// Servers in a private network often have no certificate.
	default:
		// The password is sent with every request.
		return errors.New("the calendar address must start with https://")
	}
	if parsed.User != nil || parsed.RawQuery != "" {
		// Everyone who can write to the project sees the settings.
		return errors.New("the calendar address must not contain a username, a password or parameters")
	}

	parsed.Host = strings.ToLower(parsed.Host)
	if isOwnCalendar(parsed) {
		// A project which imports itself would double its tasks with every sync.
		return errors.New("projects of this Vikunja instance can't be imported")
	}
	parsed.ForceQuery = false
	parsed.Fragment = ""
	parsed.RawFragment = ""
	return nil
}

func isOwnCalendar(address *url.URL) bool {
	own, err := url.Parse(config.ServicePublicURL.GetString())
	if err != nil || own.Host == "" {
		return false
	}
	host := strings.TrimSuffix(address.Hostname(), ".")
	// Proxies resolve paths like /x/../dav/ before they pass them on.
	calendarPath := path.Clean("/"+address.Path) + "/"
	return strings.EqualFold(host, own.Hostname()) &&
		strings.HasPrefix(calendarPath, strings.TrimRight(own.Path, "/")+"/dav/")
}
