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

package geocoder

import (
	"encoding/json"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

type provider interface {
	searchURL(base *url.URL, query string) *url.URL
	parse(body []byte) ([]Result, error)
	// Whether all searches of this instance together may only send one request per second.
	limited() bool
}

func searchURL(base *url.URL, path string, params map[string]string) *url.URL {
	address := base.JoinPath(path)
	// Hosted geocoders expect their API key in the query, so what the admin configured stays.
	values := address.Query()
	for name, value := range params {
		values.Set(name, value)
	}
	address.RawQuery = values.Encode()
	return address
}

type nominatim struct{}

func (nominatim) limited() bool {
	return true
}

func (nominatim) searchURL(base *url.URL, query string) *url.URL {
	return searchURL(base, "search", map[string]string{
		"q":      query,
		"format": "jsonv2",
		"limit":  strconv.Itoa(maxResults),
	})
}

func (nominatim) parse(body []byte) ([]Result, error) {
	places := []struct {
		DisplayName string `json:"display_name"`
		Lat         string `json:"lat"`
		Lon         string `json:"lon"`
	}{}
	if err := json.Unmarshal(body, &places); err != nil {
		return nil, err
	}

	results := make([]Result, 0, len(places))
	for _, place := range places {
		latitude, err := strconv.ParseFloat(place.Lat, 64)
		if err != nil {
			continue
		}
		longitude, err := strconv.ParseFloat(place.Lon, 64)
		if err != nil {
			continue
		}
		results = append(results, Result{
			Address:   place.DisplayName,
			Latitude:  latitude,
			Longitude: longitude,
		})
	}
	return results, nil
}

type photon struct{}

func (photon) limited() bool {
	return false
}

func (photon) searchURL(base *url.URL, query string) *url.URL {
	return searchURL(base, "api", map[string]string{
		"q":     query,
		"limit": strconv.Itoa(maxResults),
	})
}

type photonProperties struct {
	Name        string `json:"name"`
	Street      string `json:"street"`
	HouseNumber string `json:"housenumber"`
	District    string `json:"district"`
	Postcode    string `json:"postcode"`
	City        string `json:"city"`
	State       string `json:"state"`
	Country     string `json:"country"`
}

func (p *photonProperties) address() string {
	parts := make([]string, 0, 6)
	for _, part := range []string{
		p.Name,
		p.Street + " " + p.HouseNumber,
		p.District,
		p.Postcode + " " + p.City,
		p.State,
		p.Country,
	} {
		part = strings.TrimSpace(part)
		// Cities and streets repeat their name in the field for their own level.
		if part != "" && !slices.Contains(parts, part) {
			parts = append(parts, part)
		}
	}
	return strings.Join(parts, ", ")
}

func (photon) parse(body []byte) ([]Result, error) {
	collection := struct {
		Features []struct {
			Geometry struct {
				// GeoJSON puts the longitude first.
				Coordinates []float64 `json:"coordinates"`
			} `json:"geometry"`
			Properties photonProperties `json:"properties"`
		} `json:"features"`
	}{}
	if err := json.Unmarshal(body, &collection); err != nil {
		return nil, err
	}

	results := make([]Result, 0, len(collection.Features))
	for _, feature := range collection.Features {
		if len(feature.Geometry.Coordinates) < 2 {
			continue
		}
		results = append(results, Result{
			Address:   feature.Properties.address(),
			Latitude:  feature.Geometry.Coordinates[1],
			Longitude: feature.Geometry.Coordinates[0],
		})
	}
	return results, nil
}
