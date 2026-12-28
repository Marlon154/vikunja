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

// CanCreate checks if the auth can save an account. Every user can, link shares can't.
func (i *IntegrationAccount) CanCreate(_ *xorm.Session, a web.Auth) (bool, error) {
	_, is := a.(*user.User)
	return is, nil
}

// CanUpdate checks if the auth can change the account
func (i *IntegrationAccount) CanUpdate(s *xorm.Session, a web.Auth) (bool, error) {
	return i.isOwner(s, a)
}

// CanDelete checks if the auth can delete the account
func (i *IntegrationAccount) CanDelete(s *xorm.Session, a web.Auth) (bool, error) {
	return i.isOwner(s, a)
}

// The account of someone else looks like one which doesn't exist.
func (i *IntegrationAccount) isOwner(s *xorm.Session, a web.Auth) (bool, error) {
	u, is := a.(*user.User)
	if !is {
		return false, nil
	}
	_, err := getIntegrationAccount(s, i.ID, u.ID)
	return err == nil, err
}
