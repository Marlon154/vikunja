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

package gitea

import (
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/issues"
)

const (
	// Leaves enough room for the issue in the id of a task, which includes the server.
	maxServerLength = 200
)

var (
	namePattern = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)

	// Pages of a repository whose url users are likely to copy.
	repositoryPages = []string{"issues", "pulls", "src"}

	errInvalidRepository = errors.New("the repository must be a url like https://gitea.example.com/owner/name")
)

type repository struct {
	// Where Gitea runs, which can be below a path.
	server string
	owner  string
	name   string
}

func (r *repository) String() string {
	return r.server + "/" + r.owner + "/" + r.name
}

func (r *repository) apiURL() string {
	return r.server + "/api/v1/repos/" + r.owner + "/" + r.name
}

// The repository is saved as its full url.
func parseSettings(raw map[string]any) (*issues.Settings, *repository, error) {
	parsed, err := issues.ParseSettings(raw)
	if err != nil {
		return nil, nil, err
	}
	repo, err := parseRepository(parsed.Repository)
	if err != nil {
		return nil, nil, models.InvalidFieldErrorWithMessage([]string{"config.repository"}, err.Error())
	}
	parsed.Repository = repo.String()
	return parsed, repo, nil
}

// parseRepository accepts the url of the repository and of its most common pages. Everything before the owner is
// taken as the path Gitea runs below.
func parseRepository(value string) (*repository, error) {
	value = strings.TrimSpace(value)
	if !strings.Contains(value, "://") {
		value = "https://" + value
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.Host == "" || parsed.Scheme != "https" && parsed.Scheme != "http" {
		return nil, errInvalidRepository
	}

	path := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	for i := 2; i < len(path); i++ {
		if slices.Contains(repositoryPages, path[i]) {
			path = path[:i]
			break
		}
	}
	if len(path) < 2 {
		return nil, errInvalidRepository
	}
	last := len(path) - 1
	path[last] = strings.TrimSuffix(path[last], ".git")
	for _, segment := range path {
		if !namePattern.MatchString(segment) || segment == "." || segment == ".." {
			return nil, errInvalidRepository
		}
	}

	server := strings.Join(append([]string{parsed.Scheme + "://" + strings.ToLower(parsed.Host)}, path[:last-1]...), "/")
	if len(server) > maxServerLength {
		return nil, errInvalidRepository
	}
	return &repository{
		server: server,
		owner:  path[last-1],
		name:   path[last],
	}, nil
}
