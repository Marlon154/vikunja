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

	"src.techknowlogick.com/xormigrate"
	"xorm.io/xorm"
)

type integrationAccounts20261228072833 struct {
	ID                  int64     `xorm:"bigint autoincr not null unique pk"`
	Provider            string    `xorm:"varchar(50) not null"`
	Server              string    `xorm:"varchar(250) not null"`
	Title               string    `xorm:"varchar(250) not null default ''"`
	EncryptedCredential string    `xorm:"text not null"`
	UserID              int64     `xorm:"bigint not null INDEX"`
	Created             time.Time `xorm:"created not null"`
	Updated             time.Time `xorm:"updated not null"`
}

func (integrationAccounts20261228072833) TableName() string {
	return "integration_accounts"
}

type projectIntegrations20261228072833 struct {
	AccountID    int64 `xorm:"bigint not null default 0 INDEX"`
	OnlySelected bool  `xorm:"not null default false"`
}

func (projectIntegrations20261228072833) TableName() string {
	return "project_integrations"
}

func addIntegrationAccounts20261228072833(tx *xorm.Engine) error {
	if err := tx.Sync(integrationAccounts20261228072833{}); err != nil { //nolint:forbidigo // brand-new table, nothing to drop
		return err
	}
	return partialSync(tx, projectIntegrations20261228072833{})
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20261228072833",
		Description: "Add integration_accounts table and use accounts in project_integrations",
		Migrate:     addIntegrationAccounts20261228072833,
		Rollback: func(tx *xorm.Engine) error {
			return tx.DropTables(integrationAccounts20261228072833{})
		},
	})
}
