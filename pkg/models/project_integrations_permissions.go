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

// CanCreate checks if the auth can add an integration to the project. That is up to the owner of the project, who can
// allow it for everyone with write access.
func (p *ProjectIntegration) CanCreate(s *xorm.Session, a web.Auth) (bool, error) {
	can, err := p.canWriteProject(s, a)
	if err != nil || !can {
		return false, err
	}
	project, err := GetProjectSimpleByID(s, p.ProjectID)
	if err != nil {
		return false, err
	}
	return *project.AllowMemberIntegrations || project.isOwnerOrInstanceAdmin(s, a), nil
}

// CanConnect checks if the auth can give the integration new access to the external service
func (p *ProjectIntegration) CanConnect(s *xorm.Session, a web.Auth) (bool, error) {
	can, err := p.canChange(s, a)
	if err != nil || !can {
		return false, err
	}
	return p.CanCreate(s, a)
}

// CanUpdate checks if the auth can change the integration. Update only lets those who can't add one turn it off.
func (p *ProjectIntegration) CanUpdate(s *xorm.Session, a web.Auth) (bool, error) {
	return p.canChange(s, a)
}

// CanDelete checks if the auth can delete the integration
func (p *ProjectIntegration) CanDelete(s *xorm.Session, a web.Auth) (bool, error) {
	return p.canChange(s, a)
}

// canChange lets only the owner of the project change the integrations of others.
func (p *ProjectIntegration) canChange(s *xorm.Session, a web.Auth) (bool, error) {
	existing := &ProjectIntegration{}
	has, err := s.Where("id = ? AND project_id = ?", p.ID, p.ProjectID).Cols("owner_id").Get(existing)
	if err != nil || !has {
		return false, err
	}
	can, err := p.canWriteProject(s, a)
	if err != nil || !can {
		return false, err
	}
	if existing.OwnerID == a.GetID() {
		return true, nil
	}
	project, err := GetProjectSimpleByID(s, p.ProjectID)
	if err != nil {
		return false, err
	}
	return project.isOwnerOrInstanceAdmin(s, a), nil
}

func (p *ProjectIntegration) canWriteProject(s *xorm.Session, a web.Auth) (bool, error) {
	// The sync acts as a user.
	if _, is := a.(*LinkSharing); is {
		return false, nil
	}
	return (&Project{ID: p.ProjectID}).CanWrite(s, a)
}
