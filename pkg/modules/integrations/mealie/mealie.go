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

// Package mealie imports shopping lists from Mealie into projects.
package mealie

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/modules/integrations/remote"
	"code.vikunja.io/api/pkg/notifications"
	"code.vikunja.io/api/pkg/utils"
)

// Mealie only returns whole lists, and each one is saved in a single transaction.
const maxItems = 1000

// Provider fetches shopping lists through Mealie's REST API.
type Provider struct {
	client *http.Client
}

// NewProvider creates the provider. Users choose the server, so requests need the SSRF guard.
func NewProvider() *Provider {
	return &Provider{
		client: utils.NewSSRFSafeHTTPClient(),
	}
}

type shoppingList struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Items []item `json:"listItems"`
}

type item struct {
	ID string `json:"id"`
	// Display is the text Mealie puts together from the quantity, unit, food and note.
	Display string `json:"display"`
	Checked bool   `json:"checked"`
}

// Name returns the name of the provider
func (*Provider) Name() string {
	return "mealie"
}

// ValidateConfig checks and normalizes the settings
func (*Provider) ValidateConfig(raw map[string]any, hasCredential bool) error {
	parsed, _, err := parseSettings(raw)
	if err != nil {
		return err
	}
	if !hasCredential {
		return models.InvalidFieldErrorWithMessage([]string{"credential"}, "An API token is required.")
	}
	return models.ReplaceIntegrationConfig(raw, parsed)
}

// Fetch returns the whole list every time, because Mealie doesn't tell which items were deleted.
func (p *Provider) Fetch(ctx context.Context, req *models.IntegrationFetchRequest) (*models.IntegrationFetchResult, error) {
	_, source, err := parseSettings(req.Config)
	if err != nil {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorConfig,
			Err:  err,
		}
	}
	list, err := p.fetchList(ctx, source, req.Credential)
	if err != nil {
		return nil, err
	}

	name := strings.TrimSpace(list.Name)
	if name == "" {
		name = "Mealie"
	}
	result := &models.IntegrationFetchResult{
		Tasks:    make([]*models.ExternalTask, 0, len(list.Items)),
		Complete: true,
	}
	for _, i := range list.Items {
		if strings.TrimSpace(i.Display) == "" {
			continue
		}
		result.Tasks = append(result.Tasks, &models.ExternalTask{
			ID:          i.ID,
			URL:         source.String(),
			Title:       i.Display,
			Description: "[" + notifications.EscapeMarkdown(name) + "](" + source.String() + ")",
			Done:        i.Checked,
		})
	}
	return result, nil
}

func (p *Provider) fetchList(ctx context.Context, source *listURL, token string) (*shoppingList, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, source.apiURL(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(token))

	list := &shoppingList{}
	if _, err := remote.GetJSON(remote.SameHostClient(p.client, req.URL), req, list); err != nil {
		return nil, err
	}
	if list.ID != source.id || list.Items == nil {
		// Would look like an empty list, which completes all tasks.
		return nil, remote.Unavailable(errors.New("the response is not the shopping list"))
	}
	if len(list.Items) > maxItems {
		return nil, &models.IntegrationFetchError{
			Code: models.IntegrationErrorConfig,
			Err:  fmt.Errorf("the shopping list has more than %d items", maxItems),
		}
	}
	return list, nil
}
