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

package mealie

import (
	"errors"
	"strings"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/remote"

	"github.com/google/uuid"
)

// The page of a list is at /shopping-lists/<id>.
const listsPage = "shopping-lists"

var errInvalidList = errors.New("the shopping list must be a url like https://mealie.example.com/shopping-lists/3ebf75ae-9e4c-4dd9-991e-44361488978d")

type settings struct {
	// The full url of the list's page.
	ShoppingList string `json:"shopping_list"`
}

type listURL struct {
	// Where Mealie runs, which can be below a path.
	server string
	id     string
}

func (l *listURL) String() string {
	return l.server + "/" + listsPage + "/" + l.id
}

func (l *listURL) apiURL() string {
	return l.server + "/api/households/shopping/lists/" + l.id
}

func parseSettings(raw map[string]any) (*settings, *listURL, error) {
	parsed := &settings{}
	if err := models.DecodeIntegrationConfig(raw, parsed); err != nil {
		return nil, nil, err
	}
	list, err := parseListURL(parsed.ShoppingList)
	if err != nil {
		return nil, nil, models.InvalidFieldErrorWithMessage([]string{"config.shopping_list"}, err.Error())
	}
	parsed.ShoppingList = list.String()
	return parsed, list, nil
}

// parseListURL takes everything before the page of the list as the path Mealie runs below.
func parseListURL(value string) (*listURL, error) {
	host, path, err := remote.SplitURL(value)
	last := len(path) - 1
	if err != nil || last < 1 || path[last-1] != listsPage || !remote.ArePlainSegments(path) {
		return nil, errInvalidList
	}
	id, err := uuid.Parse(path[last])
	if err != nil {
		return nil, errInvalidList
	}
	return &listURL{
		server: strings.Join(append([]string{host}, path[:last-1]...), "/"),
		id:     id.String(),
	}, nil
}
