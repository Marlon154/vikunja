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
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"xorm.io/builder"
	"xorm.io/xorm"
)

const (
	MaxPlaceTitleLength       = 250
	MaxPlaceSpotAddressLength = 500
	MaxSpotsPerPlace          = 50
	// xorm stores JSON as TEXT on MySQL and MariaDB. The same limit everywhere, so that a dump fits every database.
	maxPlaceSpotsBytes = 1<<16 - 1

	DefaultPlaceSpotRadius int64 = 200
	MinPlaceSpotRadius     int64 = 25
	MaxPlaceSpotRadius     int64 = 50000
)

// PlaceSpot is one position a place can be found at.
type PlaceSpot struct {
	Address   string  `json:"address" maxLength:"500" doc:"An optional free text address. The server does not check that it matches the coordinates."`
	Latitude  float64 `json:"latitude" required:"true" minimum:"-90" maximum:"90" doc:"The latitude in decimal degrees (WGS 84)."`
	Longitude float64 `json:"longitude" required:"true" minimum:"-180" maximum:"180" doc:"The longitude in decimal degrees (WGS 84)."`
	Radius    int64   `json:"radius" minimum:"25" maximum:"50000" doc:"How close one has to be to count as being at this spot, in metres. Omit it to use the default of 200."`
}

// Place is a saved location of one user. Only its owner ever gets to see the spots;
// everyone else sees a TaskPlaceReference on the tasks it is attached to.
type Place struct {
	ID      int64  `xorm:"bigint autoincr not null unique pk" json:"id" param:"place" readOnly:"true" doc:"The unique, numeric id of this place."`
	Title   string `xorm:"varchar(250) not null" json:"title" valid:"dbtext,runelength(1|250)" minLength:"1" maxLength:"250" doc:"The title of the place. Everyone who can read a task with this place sees it."`
	OwnerID int64  `xorm:"bigint not null INDEX" json:"-"`
	// JSON on purpose: coordinates and addresses must never become something a query can filter by.
	Spots []*PlaceSpot `xorm:"JSON not null" json:"spots" maxItems:"50" doc:"Where the place is. One place can have several spots, for example all branches of a supermarket, or none. Replaced as a whole on update."`

	Created time.Time `xorm:"created not null" json:"created" readOnly:"true" doc:"A timestamp when this place was created. You cannot change this value."`
	Updated time.Time `xorm:"updated not null" json:"updated" readOnly:"true" doc:"A timestamp when this place was last updated. You cannot change this value."`

	web.CRUDable    `xorm:"-" json:"-"`
	web.Permissions `xorm:"-" json:"-"`
}

// TableName returns the table name for places
func (*Place) TableName() string {
	return "places"
}

func (p *Place) normalizeAndValidate() error {
	p.Title = strings.TrimSpace(p.Title)
	if p.Title == "" {
		return ErrInvalidPlace{Message: "The title of a place cannot be empty."}
	}
	if utf8.RuneCountInString(p.Title) > MaxPlaceTitleLength {
		return ErrInvalidPlace{Message: fmt.Sprintf("The title of a place may be at most %d characters long.", MaxPlaceTitleLength)}
	}

	if p.Spots == nil {
		p.Spots = []*PlaceSpot{}
	}
	if len(p.Spots) > MaxSpotsPerPlace {
		return ErrInvalidPlace{Message: fmt.Sprintf("A place may have at most %d spots.", MaxSpotsPerPlace)}
	}
	for i, spot := range p.Spots {
		if message := spot.normalizeAndValidate(); message != "" {
			return ErrInvalidPlace{Message: fmt.Sprintf("Spot %d is invalid: %s", i+1, message)}
		}
	}

	encoded, err := json.Marshal(p.Spots)
	if err != nil {
		return err
	}
	if len(encoded) > maxPlaceSpotsBytes {
		return ErrInvalidPlace{Message: "The addresses of all spots together are too long. Shorten some of them or split the place into two."}
	}
	return nil
}

// normalizeAndValidate returns what is wrong with the spot, or an empty string.
func (ps *PlaceSpot) normalizeAndValidate() string {
	if ps == nil {
		return "it cannot be null."
	}
	if utf8.RuneCountInString(ps.Address) > MaxPlaceSpotAddressLength {
		return fmt.Sprintf("the address may be at most %d characters long.", MaxPlaceSpotAddressLength)
	}
	// Asking for "inside" instead of "outside" also catches NaN, which fails every comparison.
	if inside := ps.Latitude >= -90 && ps.Latitude <= 90; !inside {
		return "the latitude must be between -90 and 90."
	}
	if inside := ps.Longitude >= -180 && ps.Longitude <= 180; !inside {
		return "the longitude must be between -180 and 180."
	}
	if ps.Radius == 0 {
		ps.Radius = DefaultPlaceSpotRadius
	}
	if ps.Radius < MinPlaceSpotRadius || ps.Radius > MaxPlaceSpotRadius {
		return fmt.Sprintf("the radius must be between %d and %d metres.", MinPlaceSpotRadius, MaxPlaceSpotRadius)
	}
	return ""
}

// Create saves a new place for the current user
func (p *Place) Create(s *xorm.Session, a web.Auth) error {
	u, err := user.GetFromAuth(a)
	if err != nil {
		return err
	}
	if err := p.normalizeAndValidate(); err != nil {
		return err
	}

	p.ID = 0
	p.OwnerID = u.ID
	_, err = s.Insert(p)
	return err
}

// ReadOne loads the full place. CanRead must have allowed it before.
func (p *Place) ReadOne(s *xorm.Session, _ web.Auth) error {
	place, err := getPlaceByID(s, p.ID)
	if err != nil {
		return err
	}
	*p = *place
	return nil
}

// ReadAll returns the places of the current user, never those of anyone else
func (p *Place) ReadAll(s *xorm.Session, a web.Auth, search string, page int, perPage int) (result interface{}, resultCount int, numberOfTotalItems int64, err error) {
	u, err := user.GetFromAuth(a)
	if user.IsErrMustNotBeLinkShare(err) {
		return nil, 0, 0, ErrGenericForbidden{}
	}
	if err != nil {
		return nil, 0, 0, err
	}

	var cond builder.Cond = builder.Eq{"owner_id": u.ID}
	if search != "" {
		cond = builder.And(cond, db.ILIKE("title", search))
	}

	places := []*Place{}
	query := s.Where(cond).OrderBy("id ASC")
	limit, start := getLimitFromPageIndex(page, perPage)
	if limit > 0 {
		query = query.Limit(limit, start)
	}
	if err := query.Find(&places); err != nil {
		return nil, 0, 0, err
	}

	total, err := s.Where(cond).Count(&Place{})
	return places, len(places), total, err
}

// Update replaces the title and all spots of a place
func (p *Place) Update(s *xorm.Session, a web.Auth) error {
	if err := p.normalizeAndValidate(); err != nil {
		return err
	}

	_, err := s.ID(p.ID).
		Cols(
			"title",
			"spots",
		).
		Update(p)
	if err != nil {
		return err
	}
	return p.ReadOne(s, a)
}

// Delete removes a place and takes it off all tasks, those in the trash included
func (p *Place) Delete(s *xorm.Session, _ web.Auth) error {
	return deletePlaces(s, builder.Eq{"id": p.ID})
}

func deletePlaces(s *xorm.Session, cond builder.Cond) error {
	// Whoever attaches a place locks it as well. Without waiting for them, their link would survive the place.
	ids, err := lockPlaces(s, cond)
	if err != nil {
		return err
	}
	if _, err := s.In("place_id", ids).Delete(&TaskPlace{}); err != nil {
		return err
	}
	_, err = s.In("id", ids).Delete(&Place{})
	return err
}

// lockPlaces returns the ids of the places which still exist. Lock tasks before places, otherwise two
// requests can wait for each other.
func lockPlaces(s *xorm.Session, cond builder.Cond) ([]int64, error) {
	ids := []int64{}
	err := lockingSession(s).
		Table("places").
		Where(cond).
		Cols("id").
		OrderBy("id ASC").
		Find(&ids)
	return ids, err
}

func getPlaceByID(s *xorm.Session, id int64) (*Place, error) {
	place := &Place{}
	exists, err := s.Where("id = ?", id).Get(place)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, ErrPlaceDoesNotExist{ID: id}
	}
	return place, nil
}

// deleteUserPlaces also removes the places from tasks which outlive the user's account.
func deleteUserPlaces(s *xorm.Session, userID int64) error {
	return deletePlaces(s, builder.Eq{"owner_id": userID})
}
