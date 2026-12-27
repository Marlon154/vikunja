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
	"strings"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
)

const (
	defaultDaysAhead = 30
	maxDaysAhead     = 90
)

type settings struct {
	DaysAhead int `json:"days_ahead"`
	// Everyone with access to the project sees the imported events.
	IncludePrivate bool `json:"include_private,omitempty"`
}

func parseSettings(raw map[string]any) (*settings, error) {
	parsed := &settings{}
	if err := models.DecodeIntegrationConfig(raw, parsed); err != nil {
		return nil, err
	}
	if parsed.DaysAhead == 0 {
		parsed.DaysAhead = defaultDaysAhead
	}
	if parsed.DaysAhead < 1 || parsed.DaysAhead > maxDaysAhead {
		return nil, models.InvalidFieldErrorWithMessage([]string{"config.days_ahead"}, "The number of days must be between 1 and 90.")
	}
	return parsed, nil
}

// IsConfigured tells whether the admin registered an app for this instance.
func IsConfigured() bool {
	missing := []string{}
	for _, key := range []config.Key{
		config.IntegrationsOutlookTenantID,
		config.IntegrationsOutlookClientID,
		config.IntegrationsOutlookClientSecret,
	} {
		if key.GetString() == "" {
			missing = append(missing, string(key))
		}
	}
	if len(missing) == 3 {
		return false
	}
	if config.ServicePublicURL.GetString() == "" {
		missing = append(missing, string(config.ServicePublicURL))
	}
	if len(missing) > 0 {
		log.Warningf("The Outlook integration is not available because these options are not set: %s", strings.Join(missing, ", "))
		return false
	}
	return true
}
