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

package github

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/models"
)

const publicHost = "github.com"

var (
	ownerPattern = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)
	namePattern  = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
)

type settings struct {
	// owner/name on github.com, the full url on GitHub Enterprise.
	Repository          string   `json:"repository"`
	Labels              []string `json:"labels,omitempty"`
	Assignee            string   `json:"assignee,omitempty"`
	IncludePullRequests bool     `json:"include_pull_requests,omitempty"`
}

type repository struct {
	host  string
	owner string
	name  string
}

func (r *repository) String() string {
	if r.host == publicHost {
		return r.owner + "/" + r.name
	}
	return "https://" + r.host + "/" + r.owner + "/" + r.name
}

func (r *repository) apiURL() string {
	base := "https://api.github.com"
	if r.host != publicHost {
		base = "https://" + r.host + "/api/v3"
	}
	return base + "/repos/" + r.owner + "/" + r.name
}

func parseSettings(raw map[string]any) (*settings, *repository, error) {
	encoded, err := json.Marshal(raw)
	if err != nil {
		return nil, nil, err
	}
	decoder := json.NewDecoder(strings.NewReader(string(encoded)))
	decoder.DisallowUnknownFields()
	parsed := &settings{}
	if err := decoder.Decode(parsed); err != nil {
		return nil, nil, models.InvalidFieldErrorWithMessage([]string{"config"}, "The GitHub settings are invalid: "+err.Error())
	}

	repo, err := parseRepository(parsed.Repository)
	if err != nil {
		return nil, nil, models.InvalidFieldErrorWithMessage([]string{"config.repository"}, err.Error())
	}
	parsed.Repository = repo.String()

	// Stays nil without labels, like after reading the settings from the cursor.
	var labels []string
	for _, label := range parsed.Labels {
		label = strings.TrimSpace(label)
		// GitHub takes the labels as one comma-separated value.
		if strings.Contains(label, ",") {
			return nil, nil, models.InvalidFieldErrorWithMessage([]string{"config.labels"}, "Labels can't contain a comma.")
		}
		if label != "" && !slices.Contains(labels, label) {
			labels = append(labels, label)
		}
	}
	parsed.Labels = labels
	parsed.Assignee = strings.TrimPrefix(strings.TrimSpace(parsed.Assignee), "@")
	return parsed, repo, nil
}

// parseRepository accepts owner/name and the url of any page of the repository. The host is checked against
// the allowed ones, because Vikunja sends requests to it.
func parseRepository(value string) (*repository, error) {
	host := publicHost
	path := strings.TrimSpace(value)
	if strings.Count(path, "/") > 1 {
		if !strings.Contains(path, "://") {
			path = "https://" + path
		}
		parsed, err := url.Parse(path)
		if err != nil {
			return nil, errors.New("the repository url is invalid")
		}
		host = strings.ToLower(parsed.Host)
		path = strings.Trim(parsed.Path, "/")
	}
	if host != publicHost && !slices.Contains(enterpriseHosts(), host) {
		return nil, fmt.Errorf("the host %q is not allowed on this Vikunja instance", host)
	}

	parts := strings.Split(path, "/")
	if len(parts) < 2 {
		return nil, errors.New("the repository must look like owner/name")
	}
	repo := &repository{
		host:  host,
		owner: parts[0],
		name:  strings.TrimSuffix(parts[1], ".git"),
	}
	if !ownerPattern.MatchString(repo.owner) || !namePattern.MatchString(repo.name) || repo.name == "." || repo.name == ".." {
		return nil, errors.New("the repository must look like owner/name")
	}
	return repo, nil
}

func enterpriseHosts() []string {
	hosts := config.IntegrationsGithubEnterpriseHosts.GetStringSlice()
	lower := make([]string, 0, len(hosts))
	for _, host := range hosts {
		lower = append(lower, strings.ToLower(host))
	}
	return lower
}
