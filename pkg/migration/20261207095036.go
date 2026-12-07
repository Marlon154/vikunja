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

type tasks20261207095036 struct {
	RepeatUnit           string `xorm:"varchar(16) not null default ''"`
	RepeatInterval       int64  `xorm:"bigint not null default 0"`
	RepeatWeekdays       int    `xorm:"int not null default 0"`
	RepeatFromCompletion bool   `xorm:"bool not null default false"`
	RepeatAnchorDay      int    `xorm:"int not null default 0"`
	RepeatSubtasks       string `xorm:"varchar(8) not null default ''"`
}

func (tasks20261207095036) TableName() string {
	return "tasks"
}

type users20261207095036 struct {
	WorkDays             int  `xorm:"int null"`
	KeepSubtasksOnRepeat bool `xorm:"bool not null default false"`
}

func (users20261207095036) TableName() string {
	return "users"
}

// Frozen copies of the repeat modes at the time of this migration.
const (
	repeatModeMonth20261207095036           = 1
	repeatModeFromCurrentDate20261207095036 = 2
)

// repeatUnitFromSeconds20261207095036 is the largest whole unit a legacy
// repeat_after interval is a multiple of.
func repeatUnitFromSeconds20261207095036(seconds int64) (string, int64) {
	const (
		minute = 60
		hour   = 60 * minute
		day    = 24 * hour
		week   = 7 * day
	)
	switch {
	case seconds%week == 0:
		return "week", seconds / week
	case seconds%day == 0:
		return "day", seconds / day
	case seconds%hour == 0:
		return "hour", seconds / hour
	case seconds%minute == 0:
		return "minute", seconds / minute
	default:
		return "second", seconds
	}
}

func addCalendarRepeat20261207095036(tx *xorm.Engine) error {
	if err := partialSync(tx, tasks20261207095036{}, users20261207095036{}); err != nil {
		return err
	}

	// Monthly mode ignored repeat_after, so it becomes "every month" whatever repeat_after holds.
	if _, err := tx.Table("tasks").
		Where("repeat_mode = ?", repeatModeMonth20261207095036).
		Update(map[string]any{"repeat_unit": "month", "repeat_interval": 1}); err != nil {
		return err
	}

	if _, err := tx.Table("tasks").
		Where("repeat_mode = ?", repeatModeFromCurrentDate20261207095036).
		Update(map[string]any{"repeat_from_completion": true}); err != nil {
		return err
	}

	// The unit is computed in Go: integer division differs between the databases
	// (MySQL's / returns a decimal). One update per distinct interval keeps it cheap.
	intervals := []int64{}
	if err := tx.Table("tasks").
		Where("repeat_after > 0 AND repeat_mode <> ?", repeatModeMonth20261207095036).
		Distinct("repeat_after").
		Find(&intervals); err != nil {
		return err
	}
	for _, seconds := range intervals {
		unit, interval := repeatUnitFromSeconds20261207095036(seconds)
		if _, err := tx.Table("tasks").
			Where("repeat_after = ? AND repeat_mode <> ?", seconds, repeatModeMonth20261207095036).
			Update(map[string]any{"repeat_unit": unit, "repeat_interval": interval}); err != nil {
			return err
		}
	}

	return nil
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20261207095036",
		Description: "Add calendar repeat units and subtask handling to tasks, and a work week and subtask default to users",
		Migrate:     addCalendarRepeat20261207095036,
		Rollback: func(tx *xorm.Engine) error {
			return nil
		},
	})
}
