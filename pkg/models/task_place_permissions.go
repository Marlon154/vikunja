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
	"code.vikunja.io/api/pkg/web"

	"xorm.io/xorm"
)

// CanRead checks if the user can see which places a task has
func (tp *TaskPlace) CanRead(s *xorm.Session, a web.Auth) (bool, int, error) {
	if _, isLinkShare := a.(*LinkSharing); isLinkShare {
		return false, 0, nil
	}
	return (&Task{ID: tp.TaskID}).CanRead(s, a)
}

// CanCreate checks if the user can attach the place, which takes owning it and write access to the task
func (tp *TaskPlace) CanCreate(s *xorm.Session, a web.Auth) (bool, error) {
	isOwner, err := (&Place{ID: tp.PlaceID}).isOwner(s, a)
	if err != nil || !isOwner {
		return false, err
	}
	return (&Task{ID: tp.TaskID}).CanUpdate(s, a)
}

// CanDelete checks if the user can take the place off the task. Write access to
// the task is enough, so members can remove places they don't own.
func (tp *TaskPlace) CanDelete(s *xorm.Session, a web.Auth) (bool, error) {
	if _, isLinkShare := a.(*LinkSharing); isLinkShare {
		return false, nil
	}
	canWrite, err := (&Task{ID: tp.TaskID}).CanUpdate(s, a)
	if err != nil || !canWrite {
		return false, err
	}
	return tp.exists(s)
}
