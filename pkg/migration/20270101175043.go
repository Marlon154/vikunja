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
	"src.techknowlogick.com/xormigrate"
	"xorm.io/xorm"
)

type integrationAccounts20270101175043 struct {
	Username        string   `xorm:"varchar(250) not null default ''"`
	CalendarServers []string `xorm:"json null"`
}

func (integrationAccounts20270101175043) TableName() string {
	return "integration_accounts"
}

func addIntegrationAccountCalendars20270101175043(tx *xorm.Engine) error {
	return partialSync(tx, integrationAccounts20270101175043{})
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20270101175043",
		Description: "Add username and calendar_servers to integration_accounts",
		Migrate:     addIntegrationAccountCalendars20270101175043,
		Rollback: func(_ *xorm.Engine) error {
			return nil
		},
	})
}
