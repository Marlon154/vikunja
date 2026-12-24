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
	"slices"
	"time"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/builder"
	"xorm.io/xorm"
)

// TaskPlace links a place to a task
type TaskPlace struct {
	ID      int64 `xorm:"bigint autoincr not null unique pk" json:"-"`
	TaskID  int64 `xorm:"bigint not null unique(task_place)" json:"-" param:"projecttask"`
	PlaceID int64 `xorm:"bigint not null INDEX unique(task_place)" json:"place_id" param:"place" required:"true" doc:"The id of the place to attach to the task. It must be one of your own places."`

	Created time.Time `xorm:"created not null" json:"created" readOnly:"true" doc:"A timestamp when this place was attached to the task. You cannot change this value."`

	web.CRUDable    `xorm:"-" json:"-"`
	web.Permissions `xorm:"-" json:"-"`
}

// TableName returns the table name for the places of tasks
func (*TaskPlace) TableName() string {
	return "task_places"
}

// TaskPlaceReference is all a task reveals about its places. Webhooks, notifications,
// exports and other users' caches contain whole tasks, so spots must never be added here.
type TaskPlaceReference struct {
	ID    int64  `json:"id" readOnly:"true" doc:"The unique, numeric id of the place."`
	Title string `json:"title" readOnly:"true" doc:"The title of the place."`
}

type placeReferenceWithTaskID struct {
	TaskID             int64
	TaskPlaceReference `xorm:"extends"`
}

// Create attaches a place to a task
func (tp *TaskPlace) Create(s *xorm.Session, a web.Auth) error {
	u, err := user.GetFromAuth(a)
	if err != nil {
		return err
	}
	if _, err := lockTaskForWrite(s, a, tp.TaskID); err != nil {
		return err
	}
	// CanCreate read the place without a lock, it can be gone by now.
	placeIDs, err := lockPlaces(s, builder.Eq{
		"id":       tp.PlaceID,
		"owner_id": u.ID,
	})
	if err != nil {
		return err
	}
	if len(placeIDs) == 0 {
		return ErrPlaceDoesNotExist{ID: tp.PlaceID}
	}

	exists, err := tp.exists(s)
	if err != nil {
		return err
	}
	if exists {
		return ErrPlaceIsAlreadyOnTask{
			PlaceID: tp.PlaceID,
			TaskID:  tp.TaskID,
		}
	}

	tp.ID = 0
	if _, err := s.Insert(tp); err != nil {
		return err
	}
	return tp.markTaskUpdated(s, a)
}

// Delete takes a place off a task
func (tp *TaskPlace) Delete(s *xorm.Session, a web.Auth) error {
	if _, err := lockTaskForWrite(s, a, tp.TaskID); err != nil {
		return err
	}

	if _, err := s.Where(tp.linkCond()).Delete(&TaskPlace{}); err != nil {
		return err
	}
	return tp.markTaskUpdated(s, a)
}

// ReadAll returns the places of a task, reduced to what every reader of the task may see
func (tp *TaskPlace) ReadAll(s *xorm.Session, a web.Auth, search string, page int, perPage int) (result interface{}, resultCount int, numberOfTotalItems int64, err error) {
	can, _, err := tp.CanRead(s, a)
	if err != nil {
		return nil, 0, 0, err
	}
	if !can {
		return nil, 0, 0, ErrNoPermissionToSeeTask{
			TaskID: tp.TaskID,
			UserID: a.GetID(),
		}
	}

	var cond builder.Cond = builder.Eq{"task_places.task_id": tp.TaskID}
	if search != "" {
		cond = builder.And(cond, db.ILIKE("places.title", search))
	}

	limit, start := getLimitFromPageIndex(page, perPage)
	rows, err := findPlaceReferences(s, cond, limit, start)
	if err != nil {
		return nil, 0, 0, err
	}
	references := make([]*TaskPlaceReference, 0, len(rows))
	for _, row := range rows {
		references = append(references, &row.TaskPlaceReference)
	}

	total, err := s.Table("task_places").
		Join("INNER", "places", "places.id = task_places.place_id").
		Where(cond).
		Count(&TaskPlace{})
	return references, len(references), total, err
}

// Bumps the task and its project so delta syncs and the CalDAV ctag pick up the change.
func (tp *TaskPlace) markTaskUpdated(s *xorm.Session, a web.Auth) error {
	if err := updateTaskLastUpdated(s, &Task{ID: tp.TaskID}); err != nil {
		return err
	}
	if err := updateProjectByTaskID(s, tp.TaskID); err != nil {
		return err
	}
	return triggerTaskUpdatedEventForTaskID(s, a, tp.TaskID)
}

// Not the bean itself as condition: xorm would leave out a zero place id and match all places of the task.
func (tp *TaskPlace) linkCond() builder.Cond {
	return builder.Eq{
		"task_id":  tp.TaskID,
		"place_id": tp.PlaceID,
	}
}

func (tp *TaskPlace) exists(s *xorm.Session) (bool, error) {
	return s.Where(tp.linkCond()).Exist(&TaskPlace{})
}

func findPlaceReferences(s *xorm.Session, cond builder.Cond, limit, start int) ([]*placeReferenceWithTaskID, error) {
	rows := []*placeReferenceWithTaskID{}
	query := s.Table("task_places").
		Select("task_places.task_id, places.id, places.title").
		Join("INNER", "places", "places.id = task_places.place_id").
		Where(cond).
		OrderBy("places.title ASC, places.id ASC")
	if limit > 0 {
		query = query.Limit(limit, start)
	}
	err := query.Find(&rows)
	return rows, err
}

// Visitors of a link share don't see places at all, not even their titles.
func addPlacesToTasks(s *xorm.Session, taskIDs []int64, taskMap map[int64]*Task, a web.Auth) error {
	if _, isLinkShare := a.(*LinkSharing); isLinkShare {
		return nil
	}

	rows, err := findPlaceReferences(s, builder.In("task_places.task_id", taskIDs), 0, 0)
	if err != nil {
		return err
	}
	for _, row := range rows {
		task := taskMap[row.TaskID]
		task.Places = append(task.Places, &row.TaskPlaceReference)
	}
	return nil
}

// copyTaskPlaces copies only links to the doer's own places, since nobody else may attach them.
func copyTaskPlaces(s *xorm.Session, newTaskIDs map[int64]int64, doer web.Auth) error {
	u, err := user.GetFromAuth(doer)
	if user.IsErrMustNotBeLinkShare(err) {
		return nil
	}
	if err != nil {
		return err
	}

	oldTaskIDs := make([]int64, 0, len(newTaskIDs))
	for oldID := range newTaskIDs {
		oldTaskIDs = append(oldTaskIDs, oldID)
	}

	oldLinks := []*TaskPlace{}
	err = s.In("task_id", oldTaskIDs).OrderBy("id ASC").Find(&oldLinks)
	if err != nil {
		return err
	}
	placeIDs := make([]int64, 0, len(oldLinks))
	for _, link := range oldLinks {
		placeIDs = append(placeIDs, link.PlaceID)
	}
	ownPlaceIDs, err := lockPlaces(s, builder.And(
		builder.In("id", placeIDs),
		builder.Eq{"owner_id": u.ID},
	))
	if err != nil {
		return err
	}

	links := make([]*TaskPlace, 0, len(oldLinks))
	for _, link := range oldLinks {
		if slices.Contains(ownPlaceIDs, link.PlaceID) {
			link.ID = 0
			link.TaskID = newTaskIDs[link.TaskID]
			links = append(links, link)
		}
	}
	// A single insert would exceed the parameter limit of the database for large projects.
	for batch := range slices.Chunk(links, 200) {
		if _, err := s.Insert(&batch); err != nil {
			return err
		}
	}
	return nil
}
