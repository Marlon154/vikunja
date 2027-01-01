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
	"strings"
	"sync"
	"testing"
	"time"

	"code.vikunja.io/api/pkg/config"
	"code.vikunja.io/api/pkg/db"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"xorm.io/builder"
	"xorm.io/xorm"
)

func syncTestIntegration(t *testing.T, id int64) *ProjectIntegration {
	t.Helper()
	inTestSession(t, func(s *xorm.Session) {
		_, err := s.ID(id).Cols("next_sync_at").NoAutoTime().Update(&ProjectIntegration{
			NextSyncAt: time.Now().Add(-time.Minute),
		})
		require.NoError(t, err)
	})
	syncDueIntegrations(context.Background())
	return getTestIntegration(t, id)
}

func serveExternalTasks(tasks ...*ExternalTask) func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
	return func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
		return &IntegrationFetchResult{
			Tasks:  tasks,
			Cursor: "next",
		}, nil
	}
}

func getImportedTask(t *testing.T, externalID string) (task *Task, exists bool) {
	t.Helper()
	task = &Task{}
	inTestSession(t, func(s *xorm.Session) {
		item := &ProjectIntegrationItem{}
		has, err := s.Where("integration_id = 1 AND external_id = ?", externalID).Get(item)
		require.NoError(t, err)
		if !has {
			return
		}
		exists, err = s.ID(item.TaskID).Get(task)
		require.NoError(t, err)
	})
	return task, exists
}

func updateImportedTask(t *testing.T, task *Task, fields ...string) {
	t.Helper()
	inTestSession(t, func(s *xorm.Session) {
		require.NoError(t, task.updateSingleTask(s, &user.User{ID: 1}, fields))
	})
}

func TestSyncDueIntegrations_Import(t *testing.T) {
	t.Run("creates tasks for open items only", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(
			&ExternalTask{
				ID:          "open",
				URL:         "https://example.com/items/open",
				Title:       "Open item",
				Description: "Some **bold** text <script>alert(1)</script> @user1",
			},
			&ExternalTask{
				ID:    "done",
				Title: "Done item",
				Done:  true,
			},
		)

		integration := syncTestIntegration(t, 1)

		require.Len(t, provider.requests, 1)
		assert.Equal(t, "fixture-cursor", provider.requests[0].Cursor)
		assert.Equal(t, map[string]any{"source": "one"}, provider.requests[0].Config)

		task, exists := getImportedTask(t, "open")
		require.True(t, exists)
		assert.Equal(t, "Open item", task.Title)
		assert.Equal(t, int64(1), task.ProjectID)
		assert.Equal(t, int64(1), task.CreatedByID)
		assert.Contains(t, task.Description, "<strong>bold</strong>")
		assert.NotContains(t, task.Description, "<script>")
		assert.NotContains(t, task.Description, "mention-user")
		db.AssertExists(t, "task_buckets", map[string]any{
			"task_id":   task.ID,
			"bucket_id": 1,
		}, false)

		_, exists = getImportedTask(t, "done")
		assert.False(t, exists)

		assert.Equal(t, "next", integration.SyncCursor)
		assert.Empty(t, integration.LastError)
		assert.Empty(t, integration.ClaimID)
		assert.True(t, integration.ClaimedUntil.IsZero())
		assert.False(t, integration.LastSuccessAt.IsZero())
		assert.WithinDuration(t, time.Now().Add(10*time.Minute), integration.NextSyncAt, time.Minute)
		assert.Equal(t, 2024, integration.Updated.Year(), "a sync is not a change by a user")
	})
	t.Run("the same items twice", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		item := &ExternalTask{
			ID:    "item",
			Title: "Item",
		}
		provider.fetch = serveExternalTasks(item, item)

		syncTestIntegration(t, 1)
		syncTestIntegration(t, 1)

		db.AssertCount(t, "tasks", builder.Eq{"title": "Item"}, 1)
	})
	t.Run("ids differing in case", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(
			&ExternalTask{
				ID:    "item",
				Title: "Lower",
			},
			&ExternalTask{
				ID:    "ITEM",
				Title: "Upper",
			},
		)

		syncTestIntegration(t, 1)

		lower, exists := getImportedTask(t, "item")
		require.True(t, exists)
		assert.Equal(t, "Lower", lower.Title)
		upper, exists := getImportedTask(t, "ITEM")
		require.True(t, exists)
		assert.Equal(t, "Upper", upper.Title)
	})
	t.Run("description which can't be converted", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(
			&ExternalTask{
				ID:          "table",
				Title:       "Huge table",
				Description: strings.Repeat("|a", 1000) + "|\n" + strings.Repeat("|-", 1000) + "|\n" + strings.Repeat("|<b>\n", 5000),
			},
			&ExternalTask{
				ID:    "next",
				Title: "Next item",
			},
		)

		integration := syncTestIntegration(t, 1)

		assert.Empty(t, integration.LastError)
		task, exists := getImportedTask(t, "table")
		require.True(t, exists)
		assert.Contains(t, task.Description, "<pre><code>|a|a")
		assert.NotContains(t, task.Description, "<b>")
		_, exists = getImportedTask(t, "next")
		assert.True(t, exists)
	})
	t.Run("unusual values", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(
			&ExternalTask{
				ID:    "untitled",
				Title: "  ",
			},
			&ExternalTask{
				ID:          "long",
				Title:       strings.Repeat("ä", MaxTaskTitleLength+1),
				Description: "nul \x00 and invalid \xff",
			},
			&ExternalTask{
				ID:    "link",
				URL:   "https://example.com/" + strings.Repeat("a", 70000),
				Title: "Long link",
			},
			&ExternalTask{
				Title: "No id",
			},
			&ExternalTask{
				ID:    strings.Repeat("i", integrationMaxExternalIDLength+1),
				Title: "Id too long",
			},
		)

		integration := syncTestIntegration(t, 1)
		require.Empty(t, integration.LastError)

		untitled, exists := getImportedTask(t, "untitled")
		require.True(t, exists)
		assert.Equal(t, "untitled", untitled.Title)
		long, exists := getImportedTask(t, "long")
		require.True(t, exists)
		assert.Equal(t, strings.Repeat("ä", MaxTaskTitleLength), long.Title)
		db.AssertExists(t, "project_integration_items", map[string]any{
			"external_id":  "link",
			"external_url": "",
		}, false)
		db.AssertMissing(t, "tasks", map[string]any{"title": "No id"})
		db.AssertMissing(t, "tasks", map[string]any{"title": "Id too long"})
	})
}

func TestSyncDueIntegrations_Update(t *testing.T) {
	original := ExternalTask{
		ID:          "item",
		Title:       "Title",
		Description: "Description",
	}
	// Imports the original, then runs change on the task and syncs again with what external returns.
	resync := func(t *testing.T, change func(task *Task), external ...ExternalTask) (before, after *Task) {
		t.Helper()
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(&original)
		syncTestIntegration(t, 1)
		before, exists := getImportedTask(t, "item")
		require.True(t, exists)
		if change != nil {
			change(before)
		}

		for _, e := range external {
			provider.fetch = serveExternalTasks(&e)
			integration := syncTestIntegration(t, 1)
			require.Empty(t, integration.LastError)
		}
		after, _ = getImportedTask(t, "item")
		return before, after
	}

	t.Run("changed fields", func(t *testing.T) {
		_, task := resync(t, nil, ExternalTask{
			ID:          "item",
			Title:       "New title",
			Description: "New description",
		})

		assert.Equal(t, "New title", task.Title)
		assert.Contains(t, task.Description, "New description")
		assert.False(t, task.Done)
	})
	t.Run("removed description", func(t *testing.T) {
		_, task := resync(t, nil, ExternalTask{
			ID:    "item",
			Title: "Title",
		})

		assert.Empty(t, task.Description)
	})
	t.Run("fields of the user stay", func(t *testing.T) {
		_, task := resync(t, func(task *Task) {
			updateImportedTask(t, &Task{
				ID:       task.ID,
				Priority: 5,
			}, "priority")
		}, ExternalTask{
			ID:    "item",
			Title: "New title",
		})

		assert.Equal(t, "New title", task.Title)
		assert.Equal(t, int64(5), task.Priority)
	})
	t.Run("title changed by the user", func(t *testing.T) {
		_, task := resync(t, func(task *Task) {
			updateImportedTask(t, &Task{
				ID:    task.ID,
				Title: "My title",
			}, "title")
		}, ExternalTask{
			ID:          "item",
			Title:       "New title",
			Description: "New description",
		}, ExternalTask{
			ID:          "item",
			Title:       "Newer title",
			Description: "Newer description",
		})

		assert.Equal(t, "My title", task.Title)
		assert.Contains(t, task.Description, "Newer description")
	})
	t.Run("description changed by the user", func(t *testing.T) {
		_, task := resync(t, func(task *Task) {
			updateImportedTask(t, &Task{
				ID:          task.ID,
				Description: "<p>My notes</p>",
			}, "description")
		}, ExternalTask{
			ID:          "item",
			Title:       "New title",
			Description: "New description",
		})

		assert.Equal(t, "New title", task.Title)
		assert.Equal(t, "<p>My notes</p>", task.Description)
	})
	t.Run("done", func(t *testing.T) {
		done := original
		done.Done = true

		_, task := resync(t, nil, done)
		assert.True(t, task.Done)
		assert.False(t, task.DoneAt.IsZero())
		db.AssertExists(t, "task_buckets", map[string]any{
			"task_id":   task.ID,
			"bucket_id": 3,
		}, false)
	})
	t.Run("reopened", func(t *testing.T) {
		done := original
		done.Done = true

		_, task := resync(t, nil, done, original)

		assert.False(t, task.Done)
		assert.True(t, task.DoneAt.IsZero())
	})
	limitBucket := func(t *testing.T, bucketID int64) {
		t.Helper()
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(bucketID).Cols("limit").Update(&Bucket{Limit: 1})
			require.NoError(t, err)
		})
	}
	t.Run("done while the done bucket is full", func(t *testing.T) {
		done := original
		done.Done = true

		_, task := resync(t, func(*Task) { limitBucket(t, 3) }, done)

		assert.True(t, task.Done)
		db.AssertExists(t, "task_buckets", map[string]any{
			"task_id":   task.ID,
			"bucket_id": 3,
		}, false)
	})
	t.Run("reopened while the default bucket is full", func(t *testing.T) {
		done := original
		done.Done = true

		_, task := resync(t, func(*Task) { limitBucket(t, 1) }, done, original)

		assert.False(t, task.Done)
		db.AssertExists(t, "task_buckets", map[string]any{
			"task_id":   task.ID,
			"bucket_id": 1,
		}, false)
	})
	t.Run("done by the user while still open", func(t *testing.T) {
		renamed := original
		renamed.Title = "New title"

		_, task := resync(t, func(task *Task) {
			updateImportedTask(t, &Task{
				ID:   task.ID,
				Done: true,
			}, "done")
		}, renamed)

		assert.Equal(t, "New title", task.Title)
		assert.True(t, task.Done)
	})
	t.Run("repeating tasks are not completed", func(t *testing.T) {
		done := original
		done.Done = true

		_, task := resync(t, func(task *Task) {
			updateImportedTask(t, &Task{
				ID:          task.ID,
				RepeatAfter: 3600,
				DueDate:     time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC),
			}, "repeat_after", "due_date")
		}, done)

		assert.False(t, task.Done)
		assert.Equal(t, 2024, task.DueDate.Year())
	})
	t.Run("deleted tasks are not imported again", func(t *testing.T) {
		renamed := original
		renamed.Title = "New title"

		before, _ := resync(t, func(task *Task) {
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, task.Delete(s, &user.User{ID: 1}))
			})
		}, original, renamed)

		_, exists := getImportedTask(t, "item")
		assert.False(t, exists)
		db.AssertCount(t, "tasks", builder.In("title", []string{"Title", "New title"}), 1)
		db.AssertExists(t, "tasks", map[string]any{
			"id":    before.ID,
			"title": "Title",
		}, false)
	})
	t.Run("moved to a project the owner can't write to", func(t *testing.T) {
		renamed := original
		renamed.Title = "New title"

		_, task := resync(t, func(task *Task) {
			inTestSession(t, func(s *xorm.Session) {
				_, err := s.ID(task.ID).Cols("project_id", "index").Update(&Task{
					ProjectID: 9,
					Index:     9999,
				})
				require.NoError(t, err)
			})
		}, renamed)

		assert.Equal(t, "Title", task.Title)
	})
}

func TestSyncDueIntegrations_Pages(t *testing.T) {
	t.Run("continues in the next run after the page limit", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			cursor := req.Cursor + "+"
			return &IntegrationFetchResult{
				Tasks: []*ExternalTask{
					{
						ID:    cursor,
						Title: "Paged item",
					},
				},
				Cursor:  cursor,
				HasMore: true,
			}, nil
		}

		integration := syncTestIntegration(t, 1)

		assert.Len(t, provider.requests, integrationPagesPerSync)
		assert.Equal(t, "fixture-cursor"+strings.Repeat("+", integrationPagesPerSync), integration.SyncCursor)
		assert.WithinDuration(t, time.Now(), integration.NextSyncAt, time.Minute)
		db.AssertCount(t, "tasks", builder.Eq{"title": "Paged item"}, integrationPagesPerSync)
	})
	t.Run("keeps finished pages when a later one fails", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			if req.Cursor == "second" {
				return nil, errors.New("connection reset")
			}
			return &IntegrationFetchResult{
				Tasks: []*ExternalTask{
					{
						ID:    "item",
						Title: "First page",
					},
				},
				Cursor:  "second",
				HasMore: true,
			}, nil
		}

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, "second", integration.SyncCursor)
		assert.Equal(t, IntegrationErrorInternal, integration.LastError)
		_, exists := getImportedTask(t, "item")
		assert.True(t, exists)
	})
	t.Run("a stuck cursor", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Cursor:  req.Cursor,
				HasMore: true,
			}, nil
		}

		integration := syncTestIntegration(t, 1)

		assert.Len(t, provider.requests, 1)
		assert.Equal(t, IntegrationErrorInternal, integration.LastError)
	})
}

func TestSyncDueIntegrations_Failures(t *testing.T) {
	fail := func(err error) func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
		return func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return nil, err
		}
	}

	t.Run("rejected credential pauses", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = fail(&IntegrationFetchError{Code: IntegrationErrorAuth})

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, IntegrationErrorAuth, integration.LastError)
		assert.True(t, integration.NextSyncAt.IsZero())
		assert.True(t, integration.LastSuccessAt.IsZero())
	})
	t.Run("rate limit waits as told", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		retryAt := time.Now().Add(time.Hour)
		provider.fetch = fail(&IntegrationFetchError{
			Code:    IntegrationErrorRateLimited,
			RetryAt: retryAt,
		})

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, IntegrationErrorRateLimited, integration.LastError)
		assert.WithinDuration(t, retryAt, integration.NextSyncAt, time.Minute)
		assert.Zero(t, integration.ConsecutiveFailures)
	})
	t.Run("backs off and recovers", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = fail(&IntegrationFetchError{Code: IntegrationErrorUnavailable})

		integration := syncTestIntegration(t, 1)
		assert.Equal(t, IntegrationErrorUnavailable, integration.LastError)
		assert.WithinDuration(t, time.Now().Add(20*time.Minute), integration.NextSyncAt, time.Minute)

		integration = syncTestIntegration(t, 1)
		assert.WithinDuration(t, time.Now().Add(40*time.Minute), integration.NextSyncAt, time.Minute)

		provider.fetch = serveExternalTasks()
		integration = syncTestIntegration(t, 1)
		assert.Empty(t, integration.LastError)
		assert.Zero(t, integration.ConsecutiveFailures)
	})
	t.Run("backoff limit", func(t *testing.T) {
		now := time.Now()
		integration := &ProjectIntegration{
			PollIntervalMinutes: 10,
			ConsecutiveFailures: 1000,
		}
		integration.setSyncResult(now, false, errors.New("failed"))
		assert.Equal(t, now.Add(integrationMaxBackoff), integration.NextSyncAt)

		// Never more often than the interval.
		integration.PollIntervalMinutes = 24 * 60
		integration.setSyncResult(now, false, errors.New("failed"))
		assert.Equal(t, now.Add(24*time.Hour), integration.NextSyncAt)
	})
	t.Run("panic", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			panic("unexpected response")
		}

		assert.Equal(t, IntegrationErrorInternal, syncTestIntegration(t, 1).LastError)
	})
	t.Run("changed service.secret", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		integration := getTestIntegration(t, 1)
		integration.Credential = "token"
		require.NoError(t, integration.encryptCredential())
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(1).Cols("encrypted_credential").Update(integration)
			require.NoError(t, err)
		})

		provider.fetch = serveExternalTasks()
		require.Empty(t, syncTestIntegration(t, 1).LastError)
		require.Len(t, provider.requests, 1)
		assert.Equal(t, "token", provider.requests[0].Credential)

		config.ServiceSecret.Set("another-secret")
		integration = syncTestIntegration(t, 1)
		assert.Equal(t, IntegrationErrorCredential, integration.LastError)
		assert.False(t, integration.NextSyncAt.IsZero())
		assert.Len(t, provider.requests, 1)
	})
	t.Run("owner can only read", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(2).Cols("owner_id").Update(&ProjectIntegration{OwnerID: 1})
			require.NoError(t, err)
		})

		assert.Equal(t, IntegrationErrorOwnerAccess, syncTestIntegration(t, 2).LastError)
		assert.Empty(t, provider.requests)
	})
	t.Run("archived project", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(1).Cols("project_id").Update(&ProjectIntegration{ProjectID: 22})
			require.NoError(t, err)
		})

		integration := syncTestIntegration(t, 1)
		assert.Empty(t, integration.LastError)
		assert.True(t, integration.LastSyncedAt.IsZero())
		assert.True(t, integration.NextSyncAt.After(time.Now()))
		assert.Empty(t, provider.requests)
	})
}

func TestIntegrationDueCond_Timezone(t *testing.T) {
	setupIntegrationTest(t)
	isDue := func(nextSync time.Time, now time.Time) (due bool) {
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(1).Cols("next_sync_at").Update(&ProjectIntegration{NextSyncAt: nextSync})
			require.NoError(t, err)
			due, err = s.Where("id = 1").And(integrationDueCond(now)).Exist(&ProjectIntegration{})
			require.NoError(t, err)
		})
		return due
	}

	for _, offset := range []int{-5, 0, 2} {
		now := time.Now().In(time.FixedZone("server", offset*60*60))
		assert.False(t, isDue(now.Add(10*time.Minute), now), "offset %d", offset)
		assert.True(t, isDue(now.Add(-10*time.Minute), now), "offset %d", offset)
	}
}

func TestSyncDueIntegrations_Claims(t *testing.T) {
	t.Run("changed during the sync", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, (&ProjectIntegration{
					ID:        1,
					ProjectID: 1,
					Config:    map[string]any{"source": "changed"},
				}).Update(s, &user.User{ID: 1}))
			})
			return &IntegrationFetchResult{
				Tasks: []*ExternalTask{
					{
						ID:    "old",
						Title: "Item of the old source",
					},
				},
				Cursor: "old",
			}, nil
		}

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, "fixture-cursor", integration.SyncCursor)
		assert.True(t, integration.LastSyncedAt.IsZero())
		assert.False(t, integration.NextSyncAt.After(time.Now()), "the new settings are synced next")
		db.AssertMissing(t, "tasks", map[string]any{"title": "Item of the old source"})
	})
	t.Run("deleted during the sync", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, (&ProjectIntegration{ID: 1}).Delete(s, &user.User{ID: 1}))
			})
			return serveExternalTasks(&ExternalTask{
				ID:    "item",
				Title: "Item of a deleted integration",
			})(nil)
		}
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(1).Cols("next_sync_at").Update(&ProjectIntegration{NextSyncAt: time.Now().Add(-time.Minute)})
			require.NoError(t, err)
		})

		syncDueIntegrations(context.Background())

		db.AssertMissing(t, "tasks", map[string]any{"title": "Item of a deleted integration"})
		db.AssertMissing(t, "project_integration_items", map[string]any{"integration_id": 1})
	})
	t.Run("only one worker gets it", func(t *testing.T) {
		setupIntegrationTest(t)
		inTestSession(t, func(s *xorm.Session) {
			_, err := s.ID(1).Cols("next_sync_at").Update(&ProjectIntegration{NextSyncAt: time.Now().Add(-time.Minute)})
			require.NoError(t, err)
		})

		const workers = 8
		claims := make(chan *ProjectIntegration, workers)
		var wg sync.WaitGroup
		for range workers {
			wg.Go(func() {
				// The in-memory test database fails concurrent writers instead of making them wait.
				claim, err := claimIntegration(1)
				if err == nil && claim != nil {
					claims <- claim
				}
			})
		}
		wg.Wait()

		assert.Len(t, claims, 1)
	})
	t.Run("abandoned claim", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks()
		claim := func(until time.Time) {
			inTestSession(t, func(s *xorm.Session) {
				_, err := s.ID(1).Cols("claim_id", "claimed_until").Update(&ProjectIntegration{
					ClaimID:      "stopped",
					ClaimedUntil: until,
				})
				require.NoError(t, err)
			})
		}

		claim(time.Now().Add(time.Hour))
		syncTestIntegration(t, 1)
		assert.Empty(t, provider.requests)

		claim(time.Now().Add(-time.Minute))
		syncTestIntegration(t, 1)
		assert.Len(t, provider.requests, 1)
	})
}

func TestSyncDueIntegrations_Dates(t *testing.T) {
	day := func(d int) time.Time {
		return time.Date(2030, 1, d, 9, 30, 0, 0, time.UTC)
	}
	event := func(d int) *ExternalTask {
		return &ExternalTask{
			ID:        "event",
			Title:     "Event",
			StartDate: day(d),
			EndDate:   day(d).Add(time.Hour),
			DueDate:   day(d),
		}
	}

	t.Run("imported and moved", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(event(1))
		syncTestIntegration(t, 1)

		task, exists := getImportedTask(t, "event")
		require.True(t, exists)
		assert.True(t, day(1).Equal(task.StartDate))
		assert.True(t, day(1).Add(time.Hour).Equal(task.EndDate))
		assert.True(t, day(1).Equal(task.DueDate))

		provider.fetch = serveExternalTasks(event(2))
		syncTestIntegration(t, 1)

		task, _ = getImportedTask(t, "event")
		assert.True(t, day(2).Equal(task.StartDate))
		assert.True(t, day(2).Add(time.Hour).Equal(task.EndDate))
		assert.True(t, day(2).Equal(task.DueDate))
	})
	t.Run("changed by the user", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(event(1))
		syncTestIntegration(t, 1)
		task, _ := getImportedTask(t, "event")
		updateImportedTask(t, &Task{
			ID:      task.ID,
			DueDate: day(20),
		}, "due_date")

		provider.fetch = serveExternalTasks(event(2))
		syncTestIntegration(t, 1)

		task, _ = getImportedTask(t, "event")
		assert.True(t, day(20).Equal(task.DueDate))
		assert.True(t, day(2).Equal(task.StartDate))
	})
	t.Run("removed", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(event(1))
		syncTestIntegration(t, 1)

		provider.fetch = serveExternalTasks(&ExternalTask{
			ID:    "event",
			Title: "Event",
		})
		syncTestIntegration(t, 1)

		task, _ := getImportedTask(t, "event")
		assert.True(t, task.StartDate.IsZero())
		assert.True(t, task.DueDate.IsZero())
	})
	t.Run("out of range", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		broken := event(1)
		broken.EndDate = time.Date(11609, 9, 5, 0, 0, 0, 0, time.UTC)
		// In the year 10000 in UTC.
		broken.DueDate = time.Date(9999, 12, 31, 23, 59, 59, 0, time.FixedZone("west", -5*60*60))
		far := event(1)
		far.ID = "far"
		far.StartDate = time.Date(1900000, 1, 1, 0, 0, 0, 0, time.UTC)
		far.EndDate = time.Time{}
		provider.fetch = serveExternalTasks(broken, far)

		integration := syncTestIntegration(t, 1)

		assert.Empty(t, integration.LastError)
		task, exists := getImportedTask(t, "event")
		require.True(t, exists)
		assert.True(t, day(1).Equal(task.StartDate))
		assert.True(t, task.EndDate.IsZero(), task.EndDate)
		assert.True(t, task.DueDate.IsZero(), task.DueDate)
		task, exists = getImportedTask(t, "far")
		require.True(t, exists)
		assert.True(t, task.StartDate.IsZero(), task.StartDate)
		assert.True(t, day(1).Equal(task.DueDate))
		// The values of the last sync are compared with the task, so they must not hold the dropped dates.
		inTestSession(t, func(s *xorm.Session) {
			item := &ProjectIntegrationItem{}
			_, err := s.Where("external_id = ?", "event").Get(item)
			require.NoError(t, err)
			assert.Zero(t, item.Synced.EndDate)
		})
	})
	t.Run("set by the user on an item without dates", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		item := &ExternalTask{
			ID:    "event",
			Title: "Item",
		}
		provider.fetch = serveExternalTasks(item)
		syncTestIntegration(t, 1)
		task, _ := getImportedTask(t, "event")
		updateImportedTask(t, &Task{
			ID:      task.ID,
			DueDate: day(20),
		}, "due_date")

		item.Title = "Renamed"
		syncTestIntegration(t, 1)

		task, _ = getImportedTask(t, "event")
		assert.Equal(t, "Renamed", task.Title)
		assert.True(t, day(20).Equal(task.DueDate))
	})
}

func TestSyncDueIntegrations_Complete(t *testing.T) {
	first := &ExternalTask{
		ID:    "first",
		Title: "First",
	}
	second := &ExternalTask{
		ID:    "second",
		Title: "Second",
	}
	serveAll := func(tasks ...*ExternalTask) func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
		return func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Tasks:    tasks,
				Complete: true,
			}, nil
		}
	}

	t.Run("completes missing items and reopens them", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveAll(first, second)
		syncTestIntegration(t, 1)

		provider.fetch = serveAll(second)
		integration := syncTestIntegration(t, 1)
		require.Empty(t, integration.LastError)

		task, _ := getImportedTask(t, "first")
		assert.True(t, task.Done)
		assert.Equal(t, "First", task.Title)
		task, _ = getImportedTask(t, "second")
		assert.False(t, task.Done)
		// The item of integration 3 has the same external id as the one of integration 1.
		db.AssertExists(t, "tasks", map[string]any{
			"id":   19,
			"done": false,
		}, false)

		provider.fetch = serveAll(first, second)
		syncTestIntegration(t, 1)
		task, _ = getImportedTask(t, "first")
		assert.False(t, task.Done)
	})
	t.Run("leaves items alone which can't be imported anymore", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveAll(first, second)
		syncTestIntegration(t, 1)

		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Kept:     []string{"first", "new"},
				Complete: true,
			}, nil
		}
		syncTestIntegration(t, 1)

		task, _ := getImportedTask(t, "first")
		assert.False(t, task.Done)
		task, _ = getImportedTask(t, "second")
		assert.True(t, task.Done)
		_, exists := getImportedTask(t, "new")
		assert.False(t, exists)

		provider.fetch = serveAll()
		syncTestIntegration(t, 1)
		task, _ = getImportedTask(t, "first")
		assert.True(t, task.Done)
	})
	t.Run("missing events which could be postponed", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		running := &ExternalTask{
			ID:      "running",
			Title:   "Running",
			EndDate: time.Now().Add(time.Hour),
		}
		over := &ExternalTask{
			ID:      "over",
			Title:   "Over",
			EndDate: time.Now().Add(-time.Hour),
		}
		trashed := &ExternalTask{
			ID:      "trashed",
			Title:   "Trashed",
			EndDate: time.Now().Add(time.Hour),
		}
		provider.fetch = serveAll(first, running, over, trashed)
		syncTestIntegration(t, 1)
		task, _ := getImportedTask(t, "trashed")
		inTestSession(t, func(s *xorm.Session) {
			require.NoError(t, task.Delete(s, &user.User{ID: 1}))
		})

		var open []string
		unverified := true
		provider.fetch = func(req *IntegrationFetchRequest) (result *IntegrationFetchResult, err error) {
			open, err = req.OpenEvents()
			return &IntegrationFetchResult{
				Complete:   true,
				Unverified: unverified,
			}, err
		}
		integration := syncTestIntegration(t, 1)
		require.Empty(t, integration.LastError)

		assert.ElementsMatch(t, []string{"running", "over"}, open)
		task, _ = getImportedTask(t, "running")
		assert.False(t, task.Done)
		task, _ = getImportedTask(t, "over")
		assert.True(t, task.Done)
		task, _ = getImportedTask(t, "first")
		assert.True(t, task.Done)

		unverified = false
		syncTestIntegration(t, 1)
		assert.Equal(t, []string{"running"}, open)
		task, _ = getImportedTask(t, "running")
		assert.True(t, task.Done)
	})
	t.Run("completes finished events", func(t *testing.T) {
		for name, result := range map[string]*IntegrationFetchResult{
			"unverified":       {Unverified: true},
			"settings changed": {SettingsChanged: true},
		} {
			t.Run(name, func(t *testing.T) {
				provider := setupIntegrationTest(t)
				event := func(id string) *ExternalTask {
					return &ExternalTask{
						ID:      id,
						Title:   id,
						EndDate: time.Now().Add(time.Hour),
					}
				}
				provider.fetch = serveAll(event("cancelled"), event("missing"), event("kept"))
				syncTestIntegration(t, 1)

				result.Complete = true
				result.Kept = []string{"kept"}
				result.Finished = []string{"cancelled", "kept", "never imported"}
				provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
					return result, nil
				}
				integration := syncTestIntegration(t, 1)
				require.Empty(t, integration.LastError)

				task, _ := getImportedTask(t, "cancelled")
				assert.True(t, task.Done)
				task, _ = getImportedTask(t, "missing")
				assert.False(t, task.Done)
				task, _ = getImportedTask(t, "kept")
				assert.False(t, task.Done)
				_, exists := getImportedTask(t, "never imported")
				assert.False(t, exists)
			})
		}
	})
	t.Run("ended events are not looked for again", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		ended := &ExternalTask{
			ID:      "ended",
			Title:   "Ended",
			EndDate: time.Now().Add(-10 * 24 * time.Hour),
		}
		provider.fetch = serveAll(ended)
		syncTestIntegration(t, 1)
		task, _ := getImportedTask(t, "ended")
		// User 1 can only read project 9.
		moveTask := func(projectID int64) {
			inTestSession(t, func(s *xorm.Session) {
				_, err := s.ID(task.ID).Cols("project_id").Update(&Task{ProjectID: projectID})
				require.NoError(t, err)
			})
		}
		moveTask(9)

		var open []string
		provider.fetch = func(req *IntegrationFetchRequest) (result *IntegrationFetchResult, err error) {
			open, err = req.OpenEvents()
			return &IntegrationFetchResult{Complete: true}, err
		}
		syncTestIntegration(t, 1)
		assert.Equal(t, []string{"ended"}, open)

		integration := syncTestIntegration(t, 1)
		require.Empty(t, integration.LastError)
		assert.Empty(t, open)
		task, _ = getImportedTask(t, "ended")
		assert.False(t, task.Done)

		moveTask(1)
		syncTestIntegration(t, 1)
		assert.Empty(t, open)
		task, _ = getImportedTask(t, "ended")
		assert.True(t, task.Done)
	})
	t.Run("events which are only found later in the calendar stay open after their old end", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		// Providers don't return the new dates of an event which became private.
		provider.fetch = serveAll(&ExternalTask{
			ID:      "postponed",
			Title:   "Postponed",
			EndDate: time.Now().Add(-10 * 24 * time.Hour),
		})
		syncTestIntegration(t, 1)

		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			open, err := req.OpenEvents()
			return &IntegrationFetchResult{
				Complete: true,
				Kept:     open,
			}, err
		}
		for range 2 {
			integration := syncTestIntegration(t, 1)
			require.Empty(t, integration.LastError)
			task, _ := getImportedTask(t, "postponed")
			assert.False(t, task.Done)
		}
	})
	t.Run("reopened by the user", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveAll(first)
		syncTestIntegration(t, 1)
		provider.fetch = serveAll()
		syncTestIntegration(t, 1)
		task, _ := getImportedTask(t, "first")
		require.True(t, task.Done)
		updateImportedTask(t, &Task{ID: task.ID}, "done")

		syncTestIntegration(t, 1)

		task, _ = getImportedTask(t, "first")
		assert.False(t, task.Done)
	})
	t.Run("leaves tasks alone which only miss because of new settings", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveAll(first, second)
		syncTestIntegration(t, 1)

		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Tasks:           []*ExternalTask{second},
				Complete:        true,
				SettingsChanged: true,
			}, nil
		}
		syncTestIntegration(t, 1)
		// Also in the next syncs, which use the same settings again.
		provider.fetch = serveAll()
		syncTestIntegration(t, 1)

		detached, _ := getImportedTask(t, "first")
		assert.False(t, detached.Done)
		task, _ := getImportedTask(t, "second")
		assert.True(t, task.Done)

		provider.fetch = serveAll(&ExternalTask{
			ID:    "first",
			Title: "First again",
		})
		syncTestIntegration(t, 1)
		task, _ = getImportedTask(t, "first")
		assert.Equal(t, detached.ID, task.ID)
		assert.Equal(t, "First again", task.Title)

		provider.fetch = serveAll()
		syncTestIntegration(t, 1)
		task, _ = getImportedTask(t, "first")
		assert.True(t, task.Done)
	})
	t.Run("completes events which ended before the settings changed", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		ended := &ExternalTask{
			ID:      "ended",
			Title:   "Ended",
			EndDate: time.Now().Add(-48 * time.Hour),
		}
		upcoming := &ExternalTask{
			ID:      "upcoming",
			Title:   "Upcoming",
			EndDate: time.Now().Add(48 * time.Hour),
		}
		provider.fetch = serveAll(ended, upcoming)
		syncTestIntegration(t, 1)

		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Complete:        true,
				SettingsChanged: true,
			}, nil
		}
		integration := syncTestIntegration(t, 1)
		require.Empty(t, integration.LastError)

		task, _ := getImportedTask(t, "ended")
		assert.True(t, task.Done)
		task, _ = getImportedTask(t, "upcoming")
		assert.False(t, task.Done)
	})
	t.Run("changes only are not complete", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = serveExternalTasks(first)
		syncTestIntegration(t, 1)
		provider.fetch = serveExternalTasks()
		syncTestIntegration(t, 1)

		task, _ := getImportedTask(t, "first")
		assert.False(t, task.Done)
	})
	t.Run("with more pages", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		provider.fetch = func(*IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			return &IntegrationFetchResult{
				Cursor:   "next",
				HasMore:  true,
				Complete: true,
			}, nil
		}

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, IntegrationErrorInternal, integration.LastError)
	})
}

func TestSyncDueIntegrations_SaveCredential(t *testing.T) {
	saveCredential := func(t *testing.T, id int64, credential string) {
		t.Helper()
		inTestSession(t, func(s *xorm.Session) {
			integration := &ProjectIntegration{Credential: credential}
			require.NoError(t, integration.encryptCredential())
			_, err := s.ID(id).Cols("encrypted_credential").Update(integration)
			require.NoError(t, err)
		})
	}
	storedCredential := func(t *testing.T, integration *ProjectIntegration) string {
		t.Helper()
		credential, err := utils.DecryptFromStorage(integrationCredentialPurpose, integration.EncryptedCredential)
		require.NoError(t, err)
		return credential
	}

	t.Run("kept when the fetch fails afterwards", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		saveCredential(t, 1, "old")
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			require.NoError(t, req.SaveCredential("renewed"))
			return nil, errors.New("offline")
		}

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, "old", provider.requests[0].Credential)
		assert.Equal(t, "renewed", storedCredential(t, integration))
		assert.Equal(t, IntegrationErrorInternal, integration.LastError)
	})
	t.Run("used for the next page", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		saveCredential(t, 1, "old")
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			if len(provider.requests) == 1 {
				require.NoError(t, req.SaveCredential("renewed"))
			}
			return &IntegrationFetchResult{
				Cursor:  req.Cursor + "+",
				HasMore: len(provider.requests) == 1,
			}, nil
		}

		syncTestIntegration(t, 1)

		require.Len(t, provider.requests, 2)
		assert.Equal(t, "renewed", provider.requests[1].Credential)
	})
	t.Run("doesn't overwrite one saved during the sync", func(t *testing.T) {
		provider := setupIntegrationTest(t)
		saveCredential(t, 1, "old")
		provider.fetch = func(req *IntegrationFetchRequest) (*IntegrationFetchResult, error) {
			inTestSession(t, func(s *xorm.Session) {
				require.NoError(t, (&ProjectIntegration{
					ID:         1,
					ProjectID:  1,
					Config:     map[string]any{"source": "one"},
					Credential: "entered",
				}).Update(s, &user.User{ID: 1}))
			})
			err := req.SaveCredential("renewed")
			require.ErrorIs(t, err, errIntegrationClaimLost)
			return nil, err
		}

		integration := syncTestIntegration(t, 1)

		assert.Equal(t, "entered", storedCredential(t, integration))
		assert.Empty(t, integration.LastError)
	})
}

func TestSyncDueIntegrations_Location(t *testing.T) {
	provider := setupIntegrationTest(t)
	provider.fetch = serveExternalTasks()
	inTestSession(t, func(s *xorm.Session) {
		_, err := s.ID(1).Cols("timezone").Update(&user.User{Timezone: "Asia/Tokyo"})
		require.NoError(t, err)
	})

	syncTestIntegration(t, 1)

	require.Len(t, provider.requests, 1)
	assert.Equal(t, "Asia/Tokyo", provider.requests[0].Location.String())
}
