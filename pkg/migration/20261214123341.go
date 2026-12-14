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
	"fmt"
	"time"

	"code.vikunja.io/api/pkg/db"

	"src.techknowlogick.com/xormigrate"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

type projectViews20261214123341 struct {
	PlannerShowBusy *bool `xorm:"null default null"`
}

func (projectViews20261214123341) TableName() string {
	return "project_views"
}

// Fork-only kind, kept far from upstream's 0-3 so a later upstream kind can't collide.
const projectViewKindPlanner20261214123341 = 100

// addPlannerViews20261214123341 gives every project and saved filter without a planner
// view one, placed after its last view. Set-based so huge instances need two statements.
func addPlannerViews20261214123341(tx *xorm.Engine) error {
	if err := partialSync(tx, projectViews20261214123341{}); err != nil {
		return err
	}

	// Formatted like xorm writes DATETIME columns, in the configured database timezone.
	now := time.Now().In(tx.DatabaseTZ).Format("2006-01-02 15:04:05")
	timestamp := "?"
	if db.Type() == schemas.POSTGRES {
		// Postgres resolves an untyped parameter in a SELECT list as text, which a
		// timestamp column then rejects. A cast on SQLite would turn it into a number.
		timestamp = "CAST(? AS TIMESTAMP)"
	}

	views := tx.TableName("project_views", true)
	// One pass over project_views for the max position and whether a planner view exists.
	existing := "SELECT project_id, MAX(position) AS max_position, " +
		"MAX(CASE WHEN view_kind = " + fmt.Sprint(projectViewKindPlanner20261214123341) + " THEN 1 ELSE 0 END) AS has_planner " +
		"FROM " + views + " GROUP BY project_id"

	insert := func(source, projectID string) error {
		sql := "INSERT INTO " + views + " (title, project_id, view_kind, position, bucket_configuration_mode, created, updated) " +
			"SELECT 'Planner', " + projectID + ", " + fmt.Sprint(projectViewKindPlanner20261214123341) + ", COALESCE(m.max_position, 0) + 100, 0, " + timestamp + ", " + timestamp + " " +
			"FROM " + source + " src " +
			"LEFT JOIN (" + existing + ") m ON m.project_id = " + projectID + " " +
			"WHERE m.has_planner IS NULL OR m.has_planner = 0"
		_, err := tx.Exec(sql, now, now)
		return err
	}

	if err := insert(tx.TableName("projects", true), "src.id"); err != nil {
		return fmt.Errorf("could not add planner views to projects: %w", err)
	}
	// Saved filter views live under the pseudo project id -id-1, see getProjectIDFromSavedFilterID.
	if err := insert(tx.TableName("saved_filters", true), "(0 - src.id - 1)"); err != nil {
		return fmt.Errorf("could not add planner views to saved filters: %w", err)
	}

	return nil
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20261214123341",
		Description: "Add planner_show_busy to project views and a planner view to every project and saved filter",
		Migrate:     addPlannerViews20261214123341,
		Rollback: func(tx *xorm.Engine) error {
			return nil
		},
	})
}
