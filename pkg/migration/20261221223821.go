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

type projectIntegrations20261221223821 struct {
	ID                  int64          `xorm:"bigint autoincr not null unique pk"`
	ProjectID           int64          `xorm:"bigint not null INDEX"`
	Provider            string         `xorm:"varchar(50) not null"`
	Config              map[string]any `xorm:"JSON not null"`
	EncryptedCredential string         `xorm:"text null"`
	Disabled            bool           `xorm:"not null default false"`
	PollIntervalMinutes int64          `xorm:"bigint not null"`
	OwnerID             int64          `xorm:"bigint not null INDEX"`
	SyncCursor          string         `xorm:"text null"`
	NextSyncAt          time.Time      `xorm:"DATETIME null INDEX"`
	ClaimID             string         `xorm:"varchar(36) null"`
	ClaimedUntil        time.Time      `xorm:"DATETIME null"`
	LastSyncedAt        time.Time      `xorm:"DATETIME null"`
	LastSuccessAt       time.Time      `xorm:"DATETIME null"`
	LastError           string         `xorm:"varchar(50) null"`
	ConsecutiveFailures int64          `xorm:"bigint not null default 0"`
	Created             time.Time      `xorm:"created not null"`
	Updated             time.Time      `xorm:"updated not null"`
}

func (projectIntegrations20261221223821) TableName() string {
	return "project_integrations"
}

type projectIntegrationItems20261221223821 struct {
	ID            int64 `xorm:"bigint autoincr not null unique pk"`
	IntegrationID int64 `xorm:"bigint not null unique(integration_external_id)"`
	// Binary collation: external ids can be case-sensitive, MySQL's default collation is not. Ignored elsewhere.
	ExternalID  string         `xorm:"varchar(250) not null collate utf8mb4_bin unique(integration_external_id)"`
	ExternalURL string         `xorm:"text null"`
	TaskID      int64          `xorm:"bigint not null INDEX"`
	Synced      map[string]any `xorm:"JSON not null"`
	Created     time.Time      `xorm:"created not null"`
	Updated     time.Time      `xorm:"updated not null"`
}

func (projectIntegrationItems20261221223821) TableName() string {
	return "project_integration_items"
}

func createProjectIntegrations20261221223821(tx *xorm.Engine) error {
	return tx.Sync(projectIntegrations20261221223821{}, projectIntegrationItems20261221223821{}) //nolint:forbidigo // brand-new tables, nothing to drop
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20261221223821",
		Description: "Add project_integrations and project_integration_items tables",
		Migrate:     createProjectIntegrations20261221223821,
		Rollback: func(tx *xorm.Engine) error {
			return tx.DropTables(projectIntegrationItems20261221223821{}, projectIntegrations20261221223821{})
		},
	})
}
