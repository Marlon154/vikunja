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
	"time"

	"code.vikunja.io/api/pkg/web"

	"xorm.io/builder"
	"xorm.io/xorm"
)

// ProjectProgress sums up the tasks directly in one project.
type ProjectProgress struct {
	ProjectID    int64 `json:"project_id" doc:"The id of the project."`
	TotalTasks   int64 `json:"total_tasks" doc:"Tasks in the project, done or not. Tasks of subprojects and tasks in the trash are not counted."`
	DoneTasks    int64 `json:"done_tasks"`
	OverdueTasks int64 `json:"overdue_tasks" doc:"Open tasks whose due date has passed."`
	OpenDuration int64 `json:"open_duration" doc:"The planned duration of all open tasks in seconds. Tasks without a duration count as 0."`
	// omitzero, so a project without a due date has no field instead of a date in year 1.
	NextDueDate time.Time `json:"next_due_date,omitzero" doc:"The earliest due date of an open task. It lies in the past when that task is overdue. Not present when no open task has a due date."`
}

// GetProjectsProgress returns the progress of the projects the auth can read, by project id.
// Requested projects it can't read are left out. Without projectIDs it covers all but archived ones.
func GetProjectsProgress(s *xorm.Session, a web.Auth, projectIDs []int64, page, perPage int) (progress []*ProjectProgress, total int64, err error) {
	cond := builder.And(builder.IsNull{"deleted_at"})
	if len(projectIDs) > 0 {
		cond = cond.And(builder.In("id", projectIDs))
	} else {
		cond = cond.And(builder.Eq{"is_archived": false})
	}
	// Like in the project list, an instance admin only sees foreign projects when asking for them.
	if len(projectIDs) == 0 || !IsInstanceAdmin(s, a) {
		accessible, err := accessibleProjectIDsCond(s, a, "id")
		if err != nil {
			return nil, 0, err
		}
		cond = cond.And(accessible)
	}

	total, err = s.Table("projects").Where(cond).Count()
	if err != nil {
		return nil, 0, err
	}

	ids := []int64{}
	err = s.Table("projects").
		Where(cond).
		Cols("id").
		OrderBy("id").
		Limit(getLimitFromPageIndex(page, perPage)).
		Find(&ids)
	if err != nil {
		return nil, 0, err
	}

	progress = make([]*ProjectProgress, 0, len(ids))
	if len(ids) == 0 {
		return progress, total, nil
	}
	byProject := make(map[int64]*ProjectProgress, len(ids))
	for _, id := range ids {
		p := &ProjectProgress{ProjectID: id}
		progress = append(progress, p)
		byProject[id] = p
	}

	if err := addTaskSumsToProgress(s, ids, byProject); err != nil {
		return nil, 0, err
	}
	if err := addNextDueDatesToProgress(s, ids, byProject); err != nil {
		return nil, 0, err
	}
	return progress, total, nil
}

func addTaskSumsToProgress(s *xorm.Session, projectIDs []int64, byProject map[int64]*ProjectProgress) error {
	// done can be null, which falls through to the open branches.
	query, args, err := builder.
		Select(
			"project_id",
			"COUNT(*) AS total_tasks",
			"SUM(CASE WHEN done THEN 1 ELSE 0 END) AS done_tasks",
			"SUM(CASE WHEN done THEN 0 WHEN due_date < ? THEN 1 ELSE 0 END) AS overdue_tasks",
			"SUM(CASE WHEN done THEN 0 ELSE duration END) AS open_duration",
		).
		From("tasks").
		Where(builder.And(
			builder.In("project_id", projectIDs),
			taskNotDeletedCond("tasks"),
		)).
		GroupBy("project_id").
		ToSQL()
	if err != nil {
		return err
	}
	rows := []*ProjectProgress{}
	// The builder does not know the placeholder in the select list, which comes before its own.
	// Arguments of raw SQL are not converted to the timezone of the database.
	err = s.SQL(query, append([]any{time.Now().UTC()}, args...)...).Find(&rows)
	if err != nil {
		return err
	}
	for _, row := range rows {
		*byProject[row.ProjectID] = *row
	}
	return nil
}

func addNextDueDatesToProgress(s *xorm.Session, projectIDs []int64, byProject map[int64]*ProjectProgress) error {
	open := builder.Or(builder.Eq{"done": false}, builder.IsNull{"done"})
	next := builder.
		Select("project_id", "MIN(due_date) AS next_due").
		From("tasks").
		Where(builder.And(
			builder.In("project_id", projectIDs),
			builder.NotNull{"due_date"},
			open,
			taskNotDeletedCond("tasks"),
		)).
		GroupBy("project_id")
	// Joined rather than selected: xorm cannot read an aggregated datetime on every database.
	query := builder.
		Select("DISTINCT tasks.project_id", "tasks.due_date").
		From("tasks").
		InnerJoin(builder.As(next, "next"), "next.project_id = tasks.project_id AND next.next_due = tasks.due_date")
	tasks := []*Task{}
	if err := s.SQL(query).Find(&tasks); err != nil {
		return err
	}
	for _, task := range tasks {
		byProject[task.ProjectID].NextDueDate = task.DueDate
	}
	return nil
}
