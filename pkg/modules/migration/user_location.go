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

package migration

import (
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
)

// UserLocation returns the time zone a user's own dates are in, the service's if they set none.
// It is loaded from the DB because the migration event's user is JSON-decoded and Timezone is json:"-".
func UserLocation(userID int64) (*time.Location, error) {
	s := db.NewSession()
	defer s.Close()

	u, err := user.GetUserByID(s, userID)
	if err != nil {
		return nil, err
	}
	if u.Timezone == "" {
		return config.GetTimeZone(), nil
	}
	return time.LoadLocation(u.Timezone)
}
