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
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/xorm"
)

// CanCreate checks if the user can create a place
func (p *Place) CanCreate(_ *xorm.Session, a web.Auth) (bool, error) {
	_, isLinkShare := a.(*LinkSharing)
	return !isLinkShare, nil
}

// CanRead checks if the user can see the whole place, spots included
func (p *Place) CanRead(s *xorm.Session, a web.Auth) (bool, int, error) {
	isOwner, err := p.isOwner(s, a)
	return isOwner, int(PermissionAdmin), err
}

// CanUpdate checks if the user can update the place
func (p *Place) CanUpdate(s *xorm.Session, a web.Auth) (bool, error) {
	return p.isOwner(s, a)
}

// CanDelete checks if the user can delete the place
func (p *Place) CanDelete(s *xorm.Session, a web.Auth) (bool, error) {
	return p.isOwner(s, a)
}

// Unlike with labels, a user's bots don't count as the owner: a token for a bot
// must not reveal where its owner lives.
func (p *Place) isOwner(s *xorm.Session, a web.Auth) (bool, error) {
	// Only a real user can match, the id of a link share may equal that of an owner.
	u, err := user.GetFromAuth(a)
	if user.IsErrMustNotBeLinkShare(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	place, err := getPlaceByID(s, p.ID)
	if err != nil {
		return false, err
	}
	return place.OwnerID == u.ID, nil
}
