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
	"fmt"
	"html"
	"maps"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/cron"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/events"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/richtext"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"

	"github.com/google/uuid"
	"xorm.io/builder"
	"xorm.io/xorm"
)

const (
	// One import can create an integration for each of many repositories.
	integrationsPerTick     = 50
	integrationPagesPerSync = 10
	integrationFetchTimeout = time.Minute
	// Renewed with every page, so it only has to outlast a fetch and the import of one page.
	integrationClaimDuration = 10 * time.Minute
	integrationMaxBackoff    = 6 * time.Hour

	integrationMaxExternalIDLength = 250
	// MySQL only stores 64 KB in the column, and nobody needs such a link.
	integrationMaxURLLength = 2000
)

// Someone changed or deleted the integration, or another worker took over after the claim ran out.
var errIntegrationClaimLost = errors.New("the integration was changed during the sync")

// Projects can be restored from the archive or trash, so their integrations keep their schedule.
var errIntegrationProjectInactive = errors.New("the project is archived or in the trash")

// integrationItemValues is what the sync last saw in the external service. A field which still has this
// value in the task was not changed by a user, so the sync may update it.
type integrationItemValues struct {
	Title string `json:"title"`
	// Hashed because descriptions can be long.
	DescriptionHash string `json:"description_hash"`
	// Unix timestamps, so the values can be compared with ==. Zero means no date.
	StartDate int64 `json:"start_date,omitempty"`
	EndDate   int64 `json:"end_date,omitempty"`
	DueDate   int64 `json:"due_date,omitempty"`
	Done      bool  `json:"done"`
	// Detached items went missing because the settings changed, so their task must not be completed.
	Detached bool `json:"detached,omitempty"`
	// Over items are gone for good, but the owner can't change their task.
	Over bool `json:"over,omitempty"`
}

func integrationTimestamp(date time.Time) int64 {
	if date.IsZero() {
		return 0
	}
	return date.Unix()
}

// integrationSyncFailure carries the code shown to users next to the error for the log.
type integrationSyncFailure struct {
	code IntegrationSyncError
	err  error
}

func (e *integrationSyncFailure) Error() string {
	return fmt.Sprintf("%s: %v", e.code, e.err)
}

func (e *integrationSyncFailure) Unwrap() error {
	return e.err
}

// RegisterProjectIntegrationCron registers the cron which syncs all due integrations
func RegisterProjectIntegrationCron() {
	if len(integrationProviders) == 0 {
		return
	}

	// A slow external service must not make syncs pile up.
	var running atomic.Bool
	err := cron.Schedule("* * * * *", func() {
		if !running.CompareAndSwap(false, true) {
			return
		}
		defer running.Store(false)
		syncDueIntegrations(context.Background())
	})
	if err != nil {
		log.Fatalf("Could not register project integration cron: %s", err)
	}
}

func syncDueIntegrations(ctx context.Context) {
	ids, err := getDueIntegrationIDs()
	if err != nil {
		log.Errorf("[Project Integrations] Could not get due integrations: %s", err)
		return
	}

	for _, id := range ids {
		integration, err := claimIntegration(id)
		if err != nil {
			log.Errorf("[Project Integrations] Could not claim integration %d: %s", id, err)
			continue
		}
		if integration == nil {
			continue
		}

		hasMore, syncErr := integration.sync(ctx)
		if errors.Is(syncErr, errIntegrationClaimLost) {
			log.Debugf("[Project Integrations] Stopped syncing integration %d: %s", id, syncErr)
			continue
		}
		if syncErr != nil && !errors.Is(syncErr, errIntegrationProjectInactive) {
			log.Errorf("[Project Integrations] Could not sync integration %d: %s", id, syncErr)
		}
		if err := integration.finishSync(hasMore, syncErr); err != nil {
			log.Errorf("[Project Integrations] Could not save the sync result of integration %d: %s", id, err)
		}
	}
}

func integrationDueCond(now time.Time) builder.Cond {
	// Conditions are not converted to the timezone of the database like saved values are.
	now = now.UTC()
	return builder.And(
		builder.Eq{"disabled": false},
		builder.In("provider", slices.Collect(maps.Keys(integrationProviders))),
		builder.Lte{"next_sync_at": now},
		builder.Or(
			builder.IsNull{"claimed_until"},
			builder.Lt{"claimed_until": now},
		),
	)
}

func getDueIntegrationIDs() (ids []int64, err error) {
	s := db.NewSession()
	defer s.Close()

	err = s.Table("project_integrations").
		Where(integrationDueCond(time.Now())).
		OrderBy("next_sync_at ASC, id ASC").
		Limit(integrationsPerTick).
		Cols("id").
		Find(&ids)
	return ids, err
}

// claimIntegration makes sure only one worker syncs an integration, also across multiple Vikunja instances.
// It returns nil when the integration is not due anymore.
func claimIntegration(id int64) (*ProjectIntegration, error) {
	s := db.NewSession()
	defer s.Close()

	now := time.Now()
	claimID := uuid.NewString()
	claimed, err := s.Where("id = ?", id).
		And(integrationDueCond(now)).
		Cols("claim_id", "claimed_until").
		NoAutoTime().
		Update(&ProjectIntegration{
			ClaimID:      claimID,
			ClaimedUntil: now.Add(integrationClaimDuration),
		})
	if err != nil {
		return nil, err
	}
	if claimed == 0 {
		return nil, nil
	}

	integration := &ProjectIntegration{}
	_, err = s.ID(id).Get(integration)
	if err != nil {
		return nil, err
	}
	return integration, s.Commit()
}

// sync fetches and imports pages until the external service has no more changes.
func (p *ProjectIntegration) sync(ctx context.Context) (hasMore bool, err error) {
	// External data goes through several parsers. A panic would take down the server on every tick.
	defer func() {
		if r := recover(); r != nil {
			err = &integrationSyncFailure{
				code: IntegrationErrorInternal,
				err:  fmt.Errorf("panic: %v", r),
			}
		}
	}()

	owner, err := p.checkOwner()
	if err != nil {
		return false, err
	}

	credential, err := p.decryptCredential()
	if err != nil {
		return false, err
	}

	for range integrationPagesPerSync {
		page, err := p.fetchPage(ctx, &credential, owner)
		if err != nil {
			return false, err
		}
		if err := p.importPage(ctx, page); err != nil {
			return false, err
		}
		if !page.HasMore {
			return false, nil
		}
	}
	return true, nil
}

func (p *ProjectIntegration) decryptCredential() (string, error) {
	if p.AccountID != 0 {
		s := db.NewSession()
		defer s.Close()

		account, err := getIntegrationAccount(s, p.AccountID, p.OwnerID)
		if IsErrIntegrationAccountDoesNotExist(err) {
			return "", &integrationSyncFailure{
				code: IntegrationErrorAuth,
				err:  err,
			}
		}
		if err != nil {
			return "", err
		}
		return account.decryptCredential()
	}
	if p.EncryptedCredential == "" {
		return "", nil
	}

	credential, err := utils.DecryptFromStorage(integrationCredentialPurpose, p.EncryptedCredential)
	if err != nil {
		return "", &integrationSyncFailure{
			code: IntegrationErrorCredential,
			err:  err,
		}
	}
	return credential, nil
}

func (p *ProjectIntegration) fetchPage(ctx context.Context, credential *string, owner *user.User) (*IntegrationFetchResult, error) {
	ctx, cancel := context.WithTimeout(ctx, integrationFetchTimeout)
	defer cancel()

	location, err := time.LoadLocation(owner.Timezone)
	if err != nil || owner.Timezone == "" {
		location = config.GetTimeZone()
	}

	page, err := integrationProviders[p.Provider].Fetch(ctx, &IntegrationFetchRequest{
		Config:     p.Config,
		Credential: *credential,
		Cursor:     p.SyncCursor,
		Location:   location,
		SaveCredential: func(renewed string) error {
			if err := p.saveRenewedCredential(renewed); err != nil {
				return err
			}
			*credential = renewed
			return nil
		},
		OpenEvents: p.getOpenEventIDs,
	})
	if err != nil {
		return nil, err
	}
	if page.HasMore && page.Complete {
		return nil, fmt.Errorf("provider %s returned a complete result with more pages", p.Provider)
	}
	if page.HasMore && page.Cursor == p.SyncCursor {
		return nil, fmt.Errorf("provider %s returned the same cursor for the next page", p.Provider)
	}
	return page, nil
}

// saveRenewedCredential does nothing to the schedule, unlike a credential set by a user.
func (p *ProjectIntegration) saveRenewedCredential(credential string) error {
	encrypted, err := utils.EncryptForStorage(integrationCredentialPurpose, credential)
	if err != nil {
		return err
	}

	s := db.NewSession()
	defer s.Close()

	// The encrypted value is always different, so also MySQL reports an affected row when we still have the claim.
	updated, err := s.Where("id = ? AND claim_id = ?", p.ID, p.ClaimID).
		Cols("encrypted_credential").
		NoAutoTime().
		Update(&ProjectIntegration{EncryptedCredential: encrypted})
	if err != nil {
		return err
	}
	if updated == 0 {
		return errIntegrationClaimLost
	}
	return s.Commit()
}

func (p *ProjectIntegration) checkOwner() (*user.User, error) {
	s := db.NewSession()
	defer s.Close()

	return p.getOwnerWithAccess(s)
}

func (p *ProjectIntegration) getOwnerWithAccess(s *xorm.Session) (*user.User, error) {
	owners, err := user.GetUsersByIDs(s, []int64{p.OwnerID})
	if err != nil {
		return nil, err
	}
	owner, exists := owners[p.OwnerID]
	if !exists || owner.Status != user.StatusActive {
		return nil, &integrationSyncFailure{
			code: IntegrationErrorOwnerAccess,
			err:  fmt.Errorf("user %d is not active", p.OwnerID),
		}
	}

	can, err := (&Project{ID: p.ProjectID}).CanWrite(s, owner)
	if IsErrProjectIsArchived(err) || IsErrProjectDoesNotExist(err) {
		return nil, errIntegrationProjectInactive
	}
	if err != nil {
		return nil, err
	}
	if !can {
		return nil, &integrationSyncFailure{
			code: IntegrationErrorOwnerAccess,
			err:  fmt.Errorf("user %d can't write to project %d", p.OwnerID, p.ProjectID),
		}
	}
	return owner, nil
}

// importPage saves a page together with its cursor, so a page is imported completely or fetched again.
func (p *ProjectIntegration) importPage(ctx context.Context, page *IntegrationFetchResult) error {
	s := db.NewSession()
	defer s.Close()
	defer events.CleanupPending(s)

	if err := p.renewClaim(s, page.Cursor); err != nil {
		return err
	}

	owner, err := p.getOwnerWithAccess(s)
	if err != nil {
		return err
	}
	if err := p.importTasks(s, owner, page.Tasks, !p.OnlySelected); err != nil {
		return err
	}
	if page.Complete {
		if err := p.completeMissingItems(s, owner, page); err != nil {
			return err
		}
	}

	if err := s.Commit(); err != nil {
		return err
	}
	events.DispatchPending(ctx, s)
	p.SyncCursor = page.Cursor
	return nil
}

// renewClaim locks the row until the end of the transaction, so nobody can change the integration during an import.
func (p *ProjectIntegration) renewClaim(s *xorm.Session, cursor string) error {
	_, err := s.Where("id = ? AND claim_id = ?", p.ID, p.ClaimID).
		Cols("claimed_until", "sync_cursor").
		NoAutoTime().
		Update(&ProjectIntegration{
			ClaimedUntil: time.Now().Add(integrationClaimDuration),
			SyncCursor:   cursor,
		})
	if err != nil {
		return err
	}

	// MySQL reports zero affected rows when the values stay the same, so check the claim itself.
	claimed, err := s.Where("id = ? AND claim_id = ?", p.ID, p.ClaimID).Exist(&ProjectIntegration{})
	if err != nil {
		return err
	}
	if !claimed {
		return errIntegrationClaimLost
	}
	return nil
}

func (p *ProjectIntegration) importTasks(s *xorm.Session, owner *user.User, externalTasks []*ExternalTask, createNew bool) error {
	byID := make(map[string]*ExternalTask, len(externalTasks))
	ids := make([]string, 0, len(externalTasks))
	for _, external := range externalTasks {
		external = cleanExternalTask(external)
		if external.ID == "" || len(external.ID) > integrationMaxExternalIDLength {
			log.Warningf("[Project Integrations] Skipped an item of integration %d because its id is empty or too long", p.ID)
			continue
		}
		if _, exists := byID[external.ID]; !exists {
			ids = append(ids, external.ID)
		}
		byID[external.ID] = external
	}
	if len(ids) == 0 {
		return nil
	}

	existing := []*ProjectIntegrationItem{}
	err := s.Where("integration_id = ?", p.ID).In("external_id", ids).Find(&existing)
	if err != nil {
		return err
	}
	items := make(map[string]*ProjectIntegrationItem, len(existing))
	for _, item := range existing {
		items[item.ExternalID] = item
	}

	if createNew && !p.OnlySelected {
		if err := p.linkSelectedItems(s, items, ids); err != nil {
			return err
		}
	}

	newTasks := []*Task{}
	newItems := []*ProjectIntegrationItem{}
	for _, id := range ids {
		external := byID[id]
		description, err := richtext.MarkdownToHTML(external.Description)
		if err != nil {
			// Happens with huge tables. A single item must not stop the sync, anyone could create one in a public repository.
			log.Warningf("[Project Integrations] Could not convert the description of item %s of integration %d: %s", id, p.ID, err)
			description = "<pre><code>" + html.EscapeString(external.Description) + "</code></pre>"
		}
		values := integrationItemValues{
			Title:           external.Title,
			DescriptionHash: utils.Sha256Hex(description),
			StartDate:       integrationTimestamp(external.StartDate),
			EndDate:         integrationTimestamp(external.EndDate),
			DueDate:         integrationTimestamp(external.DueDate),
			Done:            external.Done,
		}

		if item, exists := items[id]; exists {
			err = item.updateTask(s, owner, external, description, values)
			if err != nil {
				return err
			}
			continue
		}
		if external.Done || !createNew {
			continue
		}

		newTasks = append(newTasks, &Task{
			Title:       external.Title,
			Description: description,
			StartDate:   external.StartDate,
			EndDate:     external.EndDate,
			DueDate:     external.DueDate,
		})
		newItems = append(newItems, &ProjectIntegrationItem{
			IntegrationID: p.ID,
			ExternalID:    external.ID,
			ExternalURL:   external.URL,
			Synced:        values,
		})
	}

	if len(newTasks) == 0 {
		return nil
	}
	err = createTasks(s, p.ProjectID, newTasks, owner, false, true, false)
	if err != nil {
		return unwrapBulkCreateError(err)
	}
	for i, item := range newItems {
		item.TaskID = newTasks[i].ID
	}
	_, err = s.Insert(&newItems)
	return err
}

// linkSelectedItems adds the items which already have a task from an import of selected issues. Both integrations
// follow the same task then, so it stays up to date when the other one is turned off or deleted.
func (p *ProjectIntegration) linkSelectedItems(s *xorm.Session, items map[string]*ProjectIntegrationItem, ids []string) error {
	selected, err := getImportedItems(s, p.ProjectID, builder.Eq{
		"provider":      p.Provider,
		"only_selected": true,
	}, ids)
	if err != nil {
		return err
	}
	for id, other := range selected {
		if items[id] != nil {
			continue
		}
		item := &ProjectIntegrationItem{
			IntegrationID: p.ID,
			ExternalID:    other.ExternalID,
			ExternalURL:   other.ExternalURL,
			TaskID:        other.TaskID,
			Synced:        other.Synced,
		}
		if _, err := s.Insert(item); err != nil {
			return err
		}
		items[id] = item
	}
	return nil
}

// getOpenItems returns all items which can still be completed.
func (p *ProjectIntegration) getOpenItems(s *xorm.Session) ([]*ProjectIntegrationItem, error) {
	items := []*ProjectIntegrationItem{}
	err := s.Where("integration_id = ?", p.ID).
		And(builder.In("task_id", builder.Select("id").From("tasks").Where(taskNotDeletedCond("tasks")))).
		OrderBy("id ASC").
		Find(&items)
	return slices.DeleteFunc(items, func(item *ProjectIntegrationItem) bool {
		return item.Synced.Done || item.Synced.Detached
	}), err
}

func (p *ProjectIntegration) getOpenEventIDs() ([]string, error) {
	s := db.NewSession()
	defer s.Close()

	items, err := p.getOpenItems(s)
	if err != nil {
		return nil, err
	}
	ids := []string{}
	for _, item := range items {
		if item.Synced.EndDate != 0 && !item.Synced.Over {
			ids = append(ids, item.ExternalID)
		}
	}
	return ids, nil
}

// completeMissingItems completes the tasks of all items which are not in the external service anymore.
func (p *ProjectIntegration) completeMissingItems(s *xorm.Session, owner *user.User, page *IntegrationFetchResult) error {
	present := make(map[string]bool, len(page.Tasks)+len(page.Kept))
	for _, id := range page.Kept {
		present[id] = true
	}
	for _, external := range page.Tasks {
		present[cleanExternalTask(external).ID] = true
	}
	finished := make(map[string]bool, len(page.Finished))
	for _, id := range page.Finished {
		finished[id] = true
	}

	items, err := p.getOpenItems(s)
	if err != nil {
		return err
	}
	now := time.Now().Unix()
	for _, item := range items {
		if present[item.ExternalID] {
			continue
		}
		// These never come back, so their tasks would stay open forever.
		over := finished[item.ExternalID] || (item.Synced.EndDate != 0 && item.Synced.EndDate <= now)
		if page.SettingsChanged && !over {
			item.Synced.Detached = true
			if _, err := s.ID(item.ID).Cols("synced").Update(item); err != nil {
				return err
			}
			continue
		}
		if page.Unverified && !over && item.Synced.EndDate != 0 {
			continue
		}
		values := item.Synced
		values.Done = true
		// Only done differs from the last sync, so nothing else is read from the external task.
		missing := &ExternalTask{
			URL:  item.ExternalURL,
			Done: true,
		}
		if err := item.updateTask(s, owner, missing, "", values); err != nil {
			return err
		}
		// Otherwise providers would search the whole calendar for it on every sync.
		if !item.Synced.Done && !item.Synced.Over {
			item.Synced.Over = true
			if _, err := s.ID(item.ID).Cols("synced").Update(item); err != nil {
				return err
			}
		}
	}
	return nil
}

// updateTask applies what changed in the external service, except for fields a user changed in the task.
func (i *ProjectIntegrationItem) updateTask(s *xorm.Session, owner *user.User, external *ExternalTask, description string, values integrationItemValues) error {
	if values == i.Synced && external.URL == i.ExternalURL {
		return nil
	}

	tasks, views, err := lockViewsAndTasksForWrite(s, owner, []int64{i.TaskID})
	if IsErrTaskDoesNotExist(err) || IsErrGenericForbidden(err) || IsErrProjectIsArchived(err) || IsErrProjectDoesNotExist(err) {
		// Deleted, or moved to where the owner can't change it.
		return nil
	}
	if err != nil {
		return err
	}
	task := tasks[i.TaskID]

	update := &Task{
		ID:                task.ID,
		ignoreBucketLimit: true,
	}
	fields := []string{}
	if values.Title != i.Synced.Title && task.Title == i.Synced.Title {
		update.Title = external.Title
		fields = append(fields, "title")
	}
	if values.DescriptionHash != i.Synced.DescriptionHash && utils.Sha256Hex(task.Description) == i.Synced.DescriptionHash {
		update.Description = description
		fields = append(fields, "description")
	}
	if values.StartDate != i.Synced.StartDate && integrationTimestamp(task.StartDate) == i.Synced.StartDate {
		update.StartDate = external.StartDate
		fields = append(fields, "start_date")
	}
	if values.EndDate != i.Synced.EndDate && integrationTimestamp(task.EndDate) == i.Synced.EndDate {
		update.EndDate = external.EndDate
		fields = append(fields, "end_date")
	}
	if values.DueDate != i.Synced.DueDate && integrationTimestamp(task.DueDate) == i.Synced.DueDate {
		update.DueDate = external.DueDate
		fields = append(fields, "due_date")
	}
	// Completing a repeating task would start its next repetition.
	if values.Done != i.Synced.Done && task.Done != external.Done && !task.isRepeating() {
		update.Done = external.Done
		fields = append(fields, "done")
	}

	if len(fields) > 0 {
		err = update.updateSingleTaskInViews(s, owner, fields, task, views, nil)
		if err != nil {
			return err
		}
	}

	// Also saved for fields the user changed, otherwise their next external change would look like a new one.
	i.Synced = values
	i.ExternalURL = external.URL
	_, err = s.ID(i.ID).Cols("synced", "external_url").Update(i)
	return err
}

// cleanExternalTask makes the item fit for storage. Postgres rejects NUL and invalid UTF-8.
func cleanExternalTask(external *ExternalTask) *ExternalTask {
	clean := func(value string) string {
		return strings.ReplaceAll(strings.ToValidUTF8(value, "\uFFFD"), "\x00", "")
	}

	cleaned := &ExternalTask{
		ID:          clean(external.ID),
		URL:         clean(external.URL),
		Title:       strings.TrimSpace(clean(external.Title)),
		Description: clean(external.Description),
		StartDate:   cleanExternalDate(external.StartDate),
		EndDate:     cleanExternalDate(external.EndDate),
		DueDate:     cleanExternalDate(external.DueDate),
		Done:        external.Done,
	}
	if cleaned.Title == "" {
		cleaned.Title = cleaned.ID
	}
	if len(cleaned.URL) > integrationMaxURLLength {
		cleaned.URL = ""
	}
	if title := []rune(cleaned.Title); len(title) > MaxTaskTitleLength {
		cleaned.Title = string(title[:MaxTaskTitleLength])
	}
	return cleaned
}

// cleanExternalDate drops dates outside of a sane range. Databases only store some of them, and a year after 9999 can't
// be sent as JSON, which would break every list with the task.
func cleanExternalDate(date time.Time) time.Time {
	if year := date.UTC().Year(); year < 1970 || year > 9998 {
		return time.Time{}
	}
	return date
}

func (p *ProjectIntegration) finishSync(hasMore bool, syncErr error) error {
	p.setSyncResult(time.Now(), hasMore, syncErr)

	s := db.NewSession()
	defer s.Close()

	accountRejected := p.LastError == IntegrationErrorAuth && p.AccountID != 0
	if accountRejected {
		if err := p.lockAccount(s); err != nil {
			return err
		}
	}

	// Does nothing if the claim was lost, whoever has it now sets the schedule.
	updated, err := s.Where("id = ? AND claim_id = ?", p.ID, p.ClaimID).
		Cols(
			"claim_id",
			"claimed_until",
			"next_sync_at",
			"last_synced_at",
			"last_success_at",
			"last_error",
			"consecutive_failures",
		).
		NoAutoTime().
		Update(&ProjectIntegration{
			NextSyncAt:          p.NextSyncAt,
			LastSyncedAt:        p.LastSyncedAt,
			LastSuccessAt:       p.LastSuccessAt,
			LastError:           p.LastError,
			ConsecutiveFailures: p.ConsecutiveFailures,
		})
	if err != nil {
		return err
	}
	if accountRejected && updated > 0 {
		// Otherwise each of them would try the same credential, until the service blocks us.
		err = resetProjectIntegrations(s, builder.Eq{
			"account_id": p.AccountID,
			"disabled":   false,
		}, &ProjectIntegration{LastError: IntegrationErrorAuth})
		if err != nil {
			return err
		}
	}
	return s.Commit()
}

// lockAccount locks the account and its integrations in the same order as an import does. A new credential waits for
// the lock, so it is not paused with the old one.
func (p *ProjectIntegration) lockAccount(s *xorm.Session) error {
	if _, err := lockingSession(s).ID(p.AccountID).Get(&IntegrationAccount{}); err != nil {
		return err
	}
	return lockingSession(s).
		Where("account_id = ?", p.AccountID).
		OrderBy("id ASC").
		Cols("id").
		Find(&[]*ProjectIntegration{})
}

func (p *ProjectIntegration) setSyncResult(now time.Time, hasMore bool, syncErr error) {
	interval := time.Duration(p.PollIntervalMinutes) * time.Minute
	p.NextSyncAt = now.Add(interval)
	if errors.Is(syncErr, errIntegrationProjectInactive) {
		return
	}

	p.LastSyncedAt = now
	if syncErr == nil {
		p.LastSuccessAt = now
		p.LastError = ""
		p.ConsecutiveFailures = 0
		if hasMore {
			p.NextSyncAt = now
		}
		return
	}

	code, retryAt := integrationErrorCode(syncErr)
	p.LastError = code
	switch code {
	case IntegrationErrorAuth:
		// Services lock accounts after too many attempts with a wrong credential.
		p.NextSyncAt = time.Time{}
	case IntegrationErrorOwnerAccess, IntegrationErrorCredential:
		// Checked without contacting the service, so just try again in case it was fixed.
	case IntegrationErrorRateLimited:
		if retryAt.After(p.NextSyncAt) {
			p.NextSyncAt = retryAt
		}
	case IntegrationErrorNotFound, IntegrationErrorConfig, IntegrationErrorHostNotAllowed, IntegrationErrorUnavailable, IntegrationErrorInternal:
		p.ConsecutiveFailures++
		backoff := interval
		for range p.ConsecutiveFailures {
			if backoff >= integrationMaxBackoff {
				break
			}
			backoff = min(backoff*2, integrationMaxBackoff)
		}
		p.NextSyncAt = now.Add(backoff)
	}
}

func integrationErrorCode(err error) (code IntegrationSyncError, retryAt time.Time) {
	var fetchErr *IntegrationFetchError
	if errors.As(err, &fetchErr) {
		known := []IntegrationSyncError{
			IntegrationErrorAuth,
			IntegrationErrorNotFound,
			IntegrationErrorRateLimited,
			IntegrationErrorConfig,
			IntegrationErrorHostNotAllowed,
		}
		if slices.Contains(known, fetchErr.Code) {
			return fetchErr.Code, fetchErr.RetryAt
		}
		return IntegrationErrorUnavailable, time.Time{}
	}

	var failure *integrationSyncFailure
	if errors.As(err, &failure) {
		return failure.code, time.Time{}
	}
	return IntegrationErrorInternal, time.Time{}
}
