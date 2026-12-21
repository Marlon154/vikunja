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

// CanRead checks if the auth can see the integrations of the project. Archived projects stay listable.
func (p *ProjectIntegration) CanRead(s *xorm.Session, a web.Auth) (bool, int, error) {
	can, err := p.canWriteProject(s, a)
	if IsErrProjectIsArchived(err) {
		err = nil
	}
	return can, int(PermissionWrite), err
}

// CanCreate checks if the auth can add an integration to the project
func (p *ProjectIntegration) CanCreate(s *xorm.Session, a web.Auth) (bool, error) {
	return p.canWriteProject(s, a)
}

// CanUpdate checks if the auth can change the integration
func (p *ProjectIntegration) CanUpdate(s *xorm.Session, a web.Auth) (bool, error) {
	return p.canChange(s, a)
}

// CanDelete checks if the auth can delete the integration
func (p *ProjectIntegration) CanDelete(s *xorm.Session, a web.Auth) (bool, error) {
	return p.canChange(s, a)
}

func (p *ProjectIntegration) canChange(s *xorm.Session, a web.Auth) (bool, error) {
	exists, err := s.Where("id = ? AND project_id = ?", p.ID, p.ProjectID).Exist(&ProjectIntegration{})
	if err != nil || !exists {
		return false, err
	}
	return p.canWriteProject(s, a)
}

func (p *ProjectIntegration) canWriteProject(s *xorm.Session, a web.Auth) (bool, error) {
	// The sync acts as a user.
	if _, is := a.(*LinkSharing); is {
		return false, nil
	}
	return (&Project{ID: p.ProjectID}).CanWrite(s, a)
}
