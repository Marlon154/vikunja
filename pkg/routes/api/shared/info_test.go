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

package shared

import (
	"os"
	"testing"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/modules/keyvalue"

	"github.com/stretchr/testify/assert"
)

func TestMain(m *testing.M) {
	log.InitLogger()
	config.InitDefaultConfig()
	keyvalue.InitStorage()
	os.Exit(m.Run())
}

func TestBuildInfoPlaces(t *testing.T) {
	assert.Equal(t, PlacesInfo{
		SearchEnabled:  false,
		MapTileURL:     "",
		MapAttribution: "© OpenStreetMap contributors",
	}, BuildInfo().Places)

	config.PlacesGeocoderURL.Set("https://user:pass@geocoder.example.com")
	config.PlacesMapTileURL.Set("https://tiles.example.com/{z}/{x}/{y}.png")
	config.PlacesMapAttribution.Set("© Example")
	t.Cleanup(func() {
		config.PlacesGeocoderURL.Set("")
		config.PlacesMapTileURL.Set("")
		config.PlacesMapAttribution.Set("© OpenStreetMap contributors")
	})
	assert.Equal(t, PlacesInfo{
		SearchEnabled:  true,
		MapTileURL:     "https://tiles.example.com/{z}/{x}/{y}.png",
		MapAttribution: "© Example",
	}, BuildInfo().Places)
}
