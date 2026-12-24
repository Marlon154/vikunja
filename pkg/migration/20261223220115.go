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

type placeSpot20261223220115 struct {
	Address   string  `json:"address"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Radius    int64   `json:"radius"`
}

type places20261223220115 struct {
	ID      int64                      `xorm:"bigint autoincr not null unique pk"`
	Title   string                     `xorm:"varchar(250) not null"`
	OwnerID int64                      `xorm:"bigint not null INDEX"`
	Spots   []*placeSpot20261223220115 `xorm:"JSON not null"`
	Created time.Time                  `xorm:"created not null"`
	Updated time.Time                  `xorm:"updated not null"`
}

func (places20261223220115) TableName() string {
	return "places"
}

type taskPlaces20261223220115 struct {
	ID      int64     `xorm:"bigint autoincr not null unique pk"`
	TaskID  int64     `xorm:"bigint not null unique(task_place)"`
	PlaceID int64     `xorm:"bigint not null INDEX unique(task_place)"`
	Created time.Time `xorm:"created not null"`
}

func (taskPlaces20261223220115) TableName() string {
	return "task_places"
}

func createPlaces20261223220115(tx *xorm.Engine) error {
	return tx.Sync(places20261223220115{}, taskPlaces20261223220115{}) //nolint:forbidigo // brand-new tables, nothing to drop
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20261223220115",
		Description: "Add places and task_places tables",
		Migrate:     createPlaces20261223220115,
		Rollback: func(tx *xorm.Engine) error {
			return tx.DropTables(taskPlaces20261223220115{}, places20261223220115{})
		},
	})
}
