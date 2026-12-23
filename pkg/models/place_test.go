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
	"math"
	"net/http"
	"strings"
	"testing"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
)

func placeIDs(places []*Place) []int64 {
	ids := make([]int64, 0, len(places))
	for _, p := range places {
		ids = append(ids, p.ID)
	}
	return ids
}

func validPlaceSpot() *PlaceSpot {
	return &PlaceSpot{
		Address:   "Main Street 1",
		Latitude:  52.52,
		Longitude: 13.405,
		Radius:    100,
	}
}

func TestPlace_Create(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	p := &Place{
		ID:      1,
		OwnerID: 2,
		Title:   "  Aldi ",
		Spots: []*PlaceSpot{
			{
				Address:   "Null Island",
				Latitude:  0,
				Longitude: 0,
			},
			{
				Latitude:  -90,
				Longitude: 180,
				Radius:    MaxPlaceSpotRadius,
			},
		},
	}
	require.NoError(t, p.Create(s, &user.User{ID: 1}))

	stored, err := getPlaceByID(s, p.ID)
	require.NoError(t, err)
	assert.NotEqual(t, int64(1), stored.ID)
	assert.Equal(t, int64(1), stored.OwnerID, "the owner always is the user who created the place")
	assert.Equal(t, "Aldi", stored.Title)
	require.Len(t, stored.Spots, 2)
	assert.Equal(t, PlaceSpot{
		Address: "Null Island",
		Radius:  DefaultPlaceSpotRadius,
	}, *stored.Spots[0])
	assert.InDelta(t, 180, stored.Spots[1].Longitude, 0)
}

func TestPlace_SpotsAreAlwaysAnArray(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()
	u := &user.User{ID: 1}

	p := &Place{Title: "Without spots"}
	require.NoError(t, p.Create(s, u))
	encoded, err := json.Marshal(p)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"spots":[]`)

	read := &Place{ID: p.ID}
	require.NoError(t, read.ReadOne(s, u))
	encoded, err = json.Marshal(read)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"spots":[]`)
	assert.NotContains(t, string(encoded), "owner")

	updated := &Place{
		ID:    1,
		Title: "Supermarket",
	}
	require.NoError(t, updated.Update(s, u))
	encoded, err = json.Marshal(updated)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"spots":[]`)
}

func TestPlace_Validation(t *testing.T) {
	withSpot := func(change func(spot *PlaceSpot)) *Place {
		spot := validPlaceSpot()
		change(spot)
		return &Place{
			ID:    1,
			Title: "Changed",
			Spots: []*PlaceSpot{
				validPlaceSpot(),
				spot,
			},
		}
	}

	invalid := map[string]struct {
		place   *Place
		message string
	}{
		"no title": {
			place:   &Place{ID: 1},
			message: "title",
		},
		"blank title": {
			place:   &Place{ID: 1, Title: " \t "},
			message: "title",
		},
		"too long title": {
			place:   &Place{ID: 1, Title: strings.Repeat("ä", 251)},
			message: "title",
		},
		"too many spots": {
			place:   &Place{ID: 1, Title: "Changed", Spots: make([]*PlaceSpot, MaxSpotsPerPlace+1)},
			message: "at most 50 spots",
		},
		"null spot": {
			place:   &Place{ID: 1, Title: "Changed", Spots: []*PlaceSpot{nil}},
			message: "Spot 1",
		},
		"latitude too small": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Latitude = -90.01 }),
			message: "Spot 2 is invalid: the latitude",
		},
		"latitude too large": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Latitude = 90.01 }),
			message: "latitude",
		},
		"latitude not a number": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Latitude = math.NaN() }),
			message: "latitude",
		},
		"longitude too small": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Longitude = -180.01 }),
			message: "longitude",
		},
		"longitude too large": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Longitude = 180.01 }),
			message: "longitude",
		},
		"longitude infinite": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Longitude = math.Inf(1) }),
			message: "longitude",
		},
		"radius negative": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Radius = -1 }),
			message: "radius",
		},
		"radius too small": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Radius = 24 }),
			message: "radius",
		},
		"radius too large": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Radius = 50001 }),
			message: "radius",
		},
		"address too long": {
			place:   withSpot(func(spot *PlaceSpot) { spot.Address = strings.Repeat("ä", 501) }),
			message: "address",
		},
	}

	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()
	u := &user.User{ID: 1}

	for name, tt := range invalid {
		t.Run(name, func(t *testing.T) {
			err := tt.place.Create(s, u)
			require.ErrorAs(t, err, &ErrInvalidPlace{})
			assert.Contains(t, err.Error(), tt.message)
			tt.place.ID = 1
			require.ErrorAs(t, tt.place.Update(s, u), &ErrInvalidPlace{})
		})
	}

	stored, err := getPlaceByID(s, 1)
	require.NoError(t, err)
	assert.Equal(t, "Supermarket", stored.Title)

	spotsWithAddress := func(address string) []*PlaceSpot {
		spots := make([]*PlaceSpot, 0, MaxSpotsPerPlace)
		for range MaxSpotsPerPlace {
			spots = append(spots, &PlaceSpot{
				Address:   address,
				Latitude:  90,
				Longitude: -180,
				Radius:    MinPlaceSpotRadius,
			})
		}
		return spots
	}
	t.Run("addresses too long for the column of MySQL", func(t *testing.T) {
		for _, char := range []string{
			"€",
			"&",
		} {
			p := &Place{
				Title: "Changed",
				Spots: spotsWithAddress(strings.Repeat(char, 500)),
			}
			err := p.Create(s, u)
			require.ErrorAs(t, err, &ErrInvalidPlace{}, char)
			assert.Contains(t, err.Error(), "too long", char)
			p.ID = 1
			require.ErrorAs(t, p.Update(s, u), &ErrInvalidPlace{}, char)
		}
	})
	t.Run("as many bytes as fit", func(t *testing.T) {
		spots := spotsWithAddress(strings.Repeat("€", 400))
		encoded, err := json.Marshal(spots)
		require.NoError(t, err)
		// Spread over several spots, because one address has at most 500 characters.
		missing := maxPlaceSpotsBytes - len(encoded)
		for i := 0; missing > 0; i++ {
			filler := min(missing, 100)
			spots[i].Address += strings.Repeat("a", filler)
			missing -= filler
		}
		p := &Place{
			Title: "Full",
			Spots: spots,
		}
		require.NoError(t, p.Create(s, u))
		stored, err := getPlaceByID(s, p.ID)
		require.NoError(t, err)
		assert.Equal(t, spots, stored.Spots)

		p.Spots[MaxSpotsPerPlace-1].Address += "a"
		require.ErrorAs(t, p.Update(s, u), &ErrInvalidPlace{})
	})
	t.Run("exactly at the limits", func(t *testing.T) {
		p := &Place{
			Title: strings.Repeat("ä", 250),
			Spots: spotsWithAddress(strings.Repeat("ä", 500)),
		}
		require.NoError(t, p.Create(s, u))
	})
}

func TestPlace_Errors(t *testing.T) {
	for _, tt := range []struct {
		err  web.HTTPErrorProcessor
		is   func(error) bool
		http int
		code int
	}{
		{
			err:  ErrPlaceDoesNotExist{ID: 1},
			is:   IsErrPlaceDoesNotExist,
			http: http.StatusNotFound,
			code: 21001,
		},
		{
			err:  ErrInvalidPlace{Message: "wrong"},
			is:   IsErrInvalidPlace,
			http: http.StatusBadRequest,
			code: 21002,
		},
		{
			err:  ErrPlaceIsAlreadyOnTask{PlaceID: 1, TaskID: 2},
			is:   IsErrPlaceIsAlreadyOnTask,
			http: http.StatusBadRequest,
			code: 21003,
		},
	} {
		assert.True(t, tt.is(tt.err.(error)))
		assert.False(t, tt.is(ErrGenericForbidden{}))
		httpErr := tt.err.HTTPError()
		assert.Equal(t, tt.http, httpErr.HTTPCode)
		assert.Equal(t, tt.code, httpErr.Code)
		assert.NotEmpty(t, httpErr.Message)
	}
}

func TestPlace_ReadAll(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	readAll := func(t *testing.T, a web.Auth, search string, page, perPage int) ([]int64, int64) {
		t.Helper()
		result, count, total, err := (&Place{}).ReadAll(s, a, search, page, perPage)
		require.NoError(t, err)
		places := result.([]*Place)
		assert.Len(t, places, count)
		return placeIDs(places), total
	}

	t.Run("only own places", func(t *testing.T) {
		ids, total := readAll(t, &user.User{ID: 1}, "", 1, 50)
		assert.Equal(t, []int64{1, 2, 3}, ids)
		assert.Equal(t, int64(3), total)

		ids, _ = readAll(t, &user.User{ID: 2}, "", 1, 50)
		assert.Equal(t, []int64{5}, ids)
	})
	t.Run("a place on a readable task is still not listed", func(t *testing.T) {
		ids, total := readAll(t, &user.User{ID: 14}, "", 1, 50)
		assert.Empty(t, ids)
		assert.Zero(t, total)
	})
	t.Run("search matches the title", func(t *testing.T) {
		ids, total := readAll(t, &user.User{ID: 1}, "SUPER", 1, 50)
		assert.Equal(t, []int64{1}, ids)
		assert.Equal(t, int64(1), total)
	})
	t.Run("search never matches an address or other people's places", func(t *testing.T) {
		for _, search := range []string{"Street", "52.52", "Library", "Home"} {
			ids, _ := readAll(t, &user.User{ID: 1}, search, 1, 50)
			assert.Empty(t, ids, search)
		}
	})
	t.Run("pagination", func(t *testing.T) {
		ids, total := readAll(t, &user.User{ID: 1}, "", 2, 2)
		assert.Equal(t, []int64{3}, ids)
		assert.Equal(t, int64(3), total)
	})
	t.Run("bots don't see their owner's places", func(t *testing.T) {
		require.NoError(t, (&Place{Title: "Bot owner's home"}).Create(s, &user.User{ID: 21}))
		ids, _ := readAll(t, &user.User{ID: 23, BotOwnerID: 21}, "", 1, 50)
		assert.Empty(t, ids)
	})
	t.Run("link share", func(t *testing.T) {
		_, _, _, err := (&Place{}).ReadAll(s, &LinkSharing{ID: 1, ProjectID: 1, Permission: PermissionAdmin}, "", 1, 50)
		require.ErrorIs(t, err, ErrGenericForbidden{})
	})
}

func TestPlace_Permissions(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	ownerOnly := map[string]func(p *Place, s *xorm.Session, a web.Auth) (bool, error){
		"read": func(p *Place, s *xorm.Session, a web.Auth) (bool, error) {
			can, _, err := p.CanRead(s, a)
			return can, err
		},
		"update": (*Place).CanUpdate,
		"delete": (*Place).CanDelete,
	}
	for name, can := range ownerOnly {
		t.Run(name, func(t *testing.T) {
			allowed, err := can(&Place{ID: 1}, s, &user.User{ID: 1})
			require.NoError(t, err)
			assert.True(t, allowed)

			denied := map[string]struct {
				placeID int64
				auth    web.Auth
			}{
				"unrelated user": {
					placeID: 1,
					auth:    &user.User{ID: 13},
				},
				"user who can read a task with the place": {
					placeID: 4,
					auth:    &user.User{ID: 14},
				},
				// Its id equals the one of the owner.
				"link share": {
					placeID: 1,
					auth: &LinkSharing{
						ID:         1,
						ProjectID:  1,
						Permission: PermissionAdmin,
					},
				},
			}
			for who, tt := range denied {
				allowed, err := can(&Place{ID: tt.placeID}, s, tt.auth)
				require.NoError(t, err, who)
				assert.False(t, allowed, who)
			}

			for _, id := range []int64{0, 9999} {
				_, err := can(&Place{ID: id}, s, &user.User{ID: 1})
				require.ErrorIs(t, err, ErrPlaceDoesNotExist{ID: id})
			}
		})
	}

	t.Run("a bot is not its owner", func(t *testing.T) {
		p := &Place{Title: "Bot owner's home"}
		require.NoError(t, p.Create(s, &user.User{ID: 21}))
		can, _, err := p.CanRead(s, &user.User{ID: 23, BotOwnerID: 21})
		require.NoError(t, err)
		assert.False(t, can)
	})

	t.Run("max permission of the owner", func(t *testing.T) {
		_, maxPermission, err := (&Place{ID: 1}).CanRead(s, &user.User{ID: 1})
		require.NoError(t, err)
		assert.Equal(t, int(PermissionAdmin), maxPermission)
	})

	t.Run("create", func(t *testing.T) {
		can, err := (&Place{}).CanCreate(s, &user.User{ID: 13})
		require.NoError(t, err)
		assert.True(t, can)

		can, err = (&Place{}).CanCreate(s, &LinkSharing{ID: 1, ProjectID: 1, Permission: PermissionAdmin})
		require.NoError(t, err)
		assert.False(t, can)
	})
}

func TestPlace_Update(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()

	p := &Place{
		ID:      1,
		OwnerID: 2,
		Title:   "Hypermarket",
		Spots:   []*PlaceSpot{validPlaceSpot()},
	}
	require.NoError(t, p.Update(s, &user.User{ID: 1}))

	stored, err := getPlaceByID(s, 1)
	require.NoError(t, err)
	assert.Equal(t, "Hypermarket", stored.Title)
	assert.Equal(t, int64(1), stored.OwnerID)
	assert.Equal(t, []*PlaceSpot{validPlaceSpot()}, stored.Spots, "the spots are replaced as a whole")
	assert.Equal(t, stored, p, "the response must match what a read returns")
	assert.Equal(t, 2018, stored.Created.Year())
	assert.Greater(t, stored.Updated.Year(), 2018)
}

func TestPlace_Delete(t *testing.T) {
	db.LoadAndAssertFixtures(t)
	s := db.NewSession()
	defer s.Close()
	u := &user.User{ID: 1}

	require.NoError(t, (&Place{ID: 1}).Delete(s, u))
	// Only on the soft-deleted task 51
	require.NoError(t, (&Place{ID: 3}).Delete(s, u))
	require.NoError(t, s.Commit())

	for _, id := range []int64{1, 3} {
		db.AssertMissing(t, "places", map[string]interface{}{"id": id})
		db.AssertMissing(t, "task_places", map[string]interface{}{"place_id": id})
	}
	db.AssertExists(t, "places", map[string]interface{}{"id": 2}, false)
	db.AssertExists(t, "task_places", map[string]interface{}{"place_id": 2, "task_id": 22}, false)
	db.AssertExists(t, "task_places", map[string]interface{}{"place_id": 4, "task_id": 49}, false)
}
