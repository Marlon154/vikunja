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
	"context"
	"errors"
	"maps"
	"slices"
	"time"

	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/events"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/web"

	"golang.org/x/sync/errgroup"
	"xorm.io/builder"
	"xorm.io/xorm"
)

const (
	// MaxIntegrationIssuesPerImport limits how many requests one import makes, because every issue needs its own.
	MaxIntegrationIssuesPerImport = 100

	integrationParallelFetches = 8
)

// IntegrationIssueImport is the result of importing selected issues.
type IntegrationIssueImport struct {
	Imported int `json:"imported" doc:"How many tasks were created."`
	Skipped  int `json:"skipped" doc:"How many issues got no task, because they are closed or already imported."`
}

// integrationIssueKey identifies an issue within an account.
type integrationIssueKey struct {
	Repository string
	Number     int64
}

type fetchedIntegrationIssue struct {
	integrationIssueKey
	task      *ExternalTask
	fetchedAt time.Time
}

// The external service is contacted between the transactions of these functions, so they don't get a session.

// ListIntegrationRepositories returns the repositories an account has access to.
func ListIntegrationRepositories(ctx context.Context, a web.Auth, accountID int64) ([]string, error) {
	provider, access, err := openIntegrationAccount[IntegrationIssueProvider](a, accountID, 0)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()
	repositories, err := provider.ListRepositories(ctx, access)
	if err != nil {
		return nil, integrationRequestError(accountID, err)
	}
	return repositories, nil
}

// ListIntegrationIssues returns the open issues an account has access to. With a project, it also tells which ones
// are already imported there.
func ListIntegrationIssues(ctx context.Context, a web.Auth, accountID int64, projectID int64, filter *IntegrationIssueFilter) (*IntegrationIssuePage, error) {
	provider, access, err := openIntegrationAccount[IntegrationIssueProvider](a, accountID, projectID)
	if err != nil {
		return nil, err
	}

	if filter.Repository != "" {
		filter.Repository, err = normalizeIssueRepository(provider, access, filter.Repository)
		if err != nil {
			return nil, err
		}
	}

	fetchCtx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()
	page, err := provider.ListIssues(fetchCtx, access, filter)
	if err != nil {
		return nil, integrationRequestError(accountID, err)
	}
	if projectID == 0 {
		return page, nil
	}

	s := db.NewReadSession()
	defer s.Close()
	ids := make([]string, 0, len(page.Issues))
	for _, issue := range page.Issues {
		ids = append(ids, issue.ID)
	}
	imported, err := getImportedItems(s, projectID, builder.Eq{"provider": provider.Name()}, ids)
	if err != nil {
		return nil, err
	}
	for _, issue := range page.Issues {
		issue.Imported = imported[issue.ID] != nil
	}
	return page, nil
}

// ImportIntegrationIssues creates a task for every issue and keeps it up to date, with one integration per repository.
// Either all issues are imported or none.
func ImportIntegrationIssues(ctx context.Context, a web.Auth, accountID int64, projectID int64, issues []*IntegrationIssue) (*IntegrationIssueImport, error) {
	if len(issues) == 0 || len(issues) > MaxIntegrationIssuesPerImport {
		return nil, InvalidFieldError([]string{"issues"})
	}
	provider, access, err := openIntegrationAccount[IntegrationIssueProvider](a, accountID, projectID)
	if err != nil {
		return nil, err
	}

	for _, issue := range issues {
		issue.Repository, err = normalizeIssueRepository(provider, access, issue.Repository)
		if err != nil {
			return nil, err
		}
	}
	fetched, err := fetchIntegrationIssues(ctx, provider, access, issues)
	if err != nil {
		return nil, integrationRequestError(accountID, err)
	}

	s, err := db.NewWriteSession()
	if err != nil {
		return nil, err
	}
	defer s.Close()
	defer events.CleanupPending(s)
	result, err := importFetchedIssues(s, a, provider, accountID, projectID, fetched)
	if err != nil {
		return nil, err
	}
	if err := s.Commit(); err != nil {
		return nil, err
	}
	events.DispatchPending(ctx, s)
	return result, nil
}

// openIntegrationAccount also checks that the user may import to the project, unless it is 0.
func openIntegrationAccount[P IntegrationAccountProvider](a web.Auth, accountID int64, projectID int64) (provider P, access *IntegrationAccess, err error) {
	u, err := user.GetFromAuth(a)
	if err != nil {
		return provider, nil, err
	}

	s := db.NewReadSession()
	defer s.Close()
	account, err := getIntegrationAccount(s, accountID, u.ID)
	if err != nil {
		return provider, nil, err
	}
	if projectID != 0 {
		if err := checkCanImportToProject(s, a, projectID); err != nil {
			return provider, nil, err
		}
	}

	provider, err = getIntegrationAccountProvider[P](account.Provider)
	if err != nil {
		return provider, nil, err
	}
	credential, err := account.decryptCredential()
	if err != nil {
		return provider, nil, integrationRequestError(accountID, err)
	}
	return provider, &IntegrationAccess{
		Server:          account.Server,
		Username:        account.Username,
		Credential:      credential,
		CalendarServers: account.CalendarServers,
	}, nil
}

// normalizeIssueRepository also makes sure the credential is not sent to another server.
func normalizeIssueRepository(provider IntegrationIssueProvider, access *IntegrationAccess, repository string) (string, error) {
	config := map[string]any{"repository": repository}
	if err := provider.ValidateConfig(config, true); err != nil {
		return "", err
	}
	server, err := provider.ServerOf(config)
	if err != nil {
		return "", err
	}
	normalized, is := config["repository"].(string)
	if !is || server != access.Server {
		return "", InvalidFieldErrorWithMessage([]string{"repository"}, "The repository is not on the server of this account.")
	}
	return normalized, nil
}

func checkCanImportToProject(s *xorm.Session, a web.Auth, projectID int64) error {
	can, err := (&ProjectIntegration{ProjectID: projectID}).CanCreate(s, a)
	if err != nil {
		return err
	}
	if !can {
		return ErrGenericForbidden{}
	}
	return nil
}

// integrationRequestError tells the user why the external service could not be read. The details are only for the log.
func integrationRequestError(accountID int64, err error) error {
	if errors.Is(err, context.Canceled) {
		return err
	}
	reason, _ := integrationErrorCode(err)
	log.Errorf("[Project Integrations] A request with account %d failed: %s", accountID, err)
	if reason == IntegrationErrorInternal {
		return err
	}
	return ErrIntegrationRequestFailed{Reason: reason}
}

func fetchIntegrationIssues(ctx context.Context, provider IntegrationIssueProvider, access *IntegrationAccess, issues []*IntegrationIssue) ([]*fetchedIntegrationIssue, error) {
	keys := make(map[integrationIssueKey]bool, len(issues))
	fetched := make([]*fetchedIntegrationIssue, 0, len(issues))
	for _, issue := range issues {
		key := integrationIssueKey{
			Repository: issue.Repository,
			Number:     issue.Number,
		}
		if !keys[key] {
			keys[key] = true
			fetched = append(fetched, &fetchedIntegrationIssue{integrationIssueKey: key})
		}
	}

	ctx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()
	group, ctx := errgroup.WithContext(ctx)
	group.SetLimit(integrationParallelFetches)
	for _, issue := range fetched {
		group.Go(func() (err error) {
			issue.task, issue.fetchedAt, err = provider.FetchIssue(ctx, access, issue.Repository, issue.Number)
			return err
		})
	}
	return fetched, group.Wait()
}

func importFetchedIssues(s *xorm.Session, a web.Auth, provider IntegrationIssueProvider, accountID int64, projectID int64, fetched []*fetchedIntegrationIssue) (*IntegrationIssueImport, error) {
	// Only one import per account at a time, otherwise two could create an integration for the same repository.
	account, err := getIntegrationAccount(lockingSession(s), accountID, a.GetID())
	if err != nil {
		return nil, err
	}
	// Access could have been revoked in the meantime.
	if err := checkCanImportToProject(s, a, projectID); err != nil {
		return nil, err
	}
	owner, err := user.GetUserByID(s, a.GetID())
	if err != nil {
		return nil, err
	}

	ids := make([]string, 0, len(fetched))
	for _, issue := range fetched {
		ids = append(ids, issue.task.ID)
	}
	imported, err := getImportedItems(s, projectID, builder.Eq{"provider": provider.Name()}, ids)
	if err != nil {
		return nil, err
	}
	// The same issue can be requested twice with different spellings of its repository.
	seen := make(map[string]bool, len(fetched))
	byRepository := make(map[string][]*fetchedIntegrationIssue)
	result := &IntegrationIssueImport{}
	for _, issue := range fetched {
		if issue.task.Done || imported[issue.task.ID] != nil || seen[issue.task.ID] {
			result.Skipped++
			continue
		}
		seen[issue.task.ID] = true
		byRepository[issue.Repository] = append(byRepository[issue.Repository], issue)
		result.Imported++
	}

	// All of them are locked before any task, like a sync does it.
	existing := []*ProjectIntegration{}
	err = lockingSession(s).
		Where("project_id = ? AND owner_id = ? AND provider = ? AND only_selected = ?", projectID, owner.ID, provider.Name(), true).
		OrderBy("id ASC").
		Find(&existing)
	if err != nil {
		return nil, err
	}
	for _, repository := range slices.Sorted(maps.Keys(byRepository)) {
		issues := byRepository[repository]
		integration, err := getOrCreateIntegrationForIssues(s, a, provider, account, projectID, existing, issues)
		if err != nil {
			return nil, err
		}
		tasks := make([]*ExternalTask, 0, len(issues))
		taskIDs := make([]string, 0, len(issues))
		for _, issue := range issues {
			tasks = append(tasks, issue.task)
			taskIDs = append(taskIDs, issue.task.ID)
		}
		// Their tasks were deleted, but the user wants them back.
		_, err = s.Where("integration_id = ?", integration.ID).
			In("external_id", taskIDs).
			Delete(&ProjectIntegrationItem{})
		if err != nil {
			return nil, err
		}
		if err := integration.importTasks(s, owner, tasks, true); err != nil {
			return nil, err
		}
	}
	return result, nil
}

func getOrCreateIntegrationForIssues(s *xorm.Session, a web.Auth, provider IntegrationIssueProvider, account *IntegrationAccount, projectID int64, existing []*ProjectIntegration, issues []*fetchedIntegrationIssue) (*ProjectIntegration, error) {
	repository := issues[0].Repository
	for _, integration := range existing {
		if integration.Config["repository"] != repository {
			continue
		}
		if integration.hasAccess() && integration.LastError == "" && !integration.Disabled {
			return integration, nil
		}
		// It would not update the new tasks, but this account could just read their issues.
		integration.AccountID = account.ID
		integration.EncryptedCredential = ""
		integration.Disabled = false
		integration.resetSync()
		return integration, resetProjectIntegrations(s, builder.Eq{"id": integration.ID}, integration,
			"account_id",
			"encrypted_credential",
			"disabled",
		)
	}

	integration := &ProjectIntegration{
		ProjectID:    projectID,
		Provider:     provider.Name(),
		Config:       map[string]any{"repository": repository},
		AccountID:    account.ID,
		OnlySelected: true,
	}
	first := slices.MinFunc(issues, func(a, b *fetchedIntegrationIssue) int {
		return a.fetchedAt.Compare(b.fetchedAt)
	})
	var err error
	integration.SyncCursor, err = provider.CursorSince(integration.Config, first.fetchedAt)
	if err != nil {
		return nil, err
	}
	return integration, integration.create(s, a)
}

// getImportedItems returns the items by external id which have a task in the project, or had one there which was moved
// to another project and is still kept up to date.
func getImportedItems(s *xorm.Session, projectID int64, integrations builder.Eq, ids []string) (map[string]*ProjectIntegrationItem, error) {
	ofProject := builder.Select("id").From("project_integrations").Where(builder.Eq{"project_id": projectID})
	inProject := builder.Select("id").From("tasks").Where(builder.Eq{"project_id": projectID})
	found := []*ProjectIntegrationItem{}
	err := s.Where(builder.In("external_id", ids)).
		And(builder.In("integration_id", builder.Select("id").From("project_integrations").Where(integrations))).
		And(builder.Or(
			builder.In("integration_id", ofProject),
			builder.In("task_id", inProject),
		)).
		And(builder.In("task_id", builder.Select("id").From("tasks").Where(taskNotDeletedCond("tasks")))).
		OrderBy("id ASC").
		Find(&found)
	if err != nil {
		return nil, err
	}
	imported := make(map[string]*ProjectIntegrationItem, len(found))
	for _, item := range found {
		imported[item.ExternalID] = item
	}
	return imported, nil
}
