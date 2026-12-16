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

package migration

import (
	"testing"
	"time"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type filter20261214123341 struct {
	Filter string `json:"filter"`
}

type projectViewsBefore20261214123341 struct {
	ID                      int64                   `xorm:"autoincr not null unique pk"`
	Title                   string                  `xorm:"varchar(255) not null"`
	ProjectID               int64                   `xorm:"not null index"`
	ViewKind                int                     `xorm:"not null"`
	Filter                  *filter20261214123341   `xorm:"json null default null"`
	Position                float64                 `xorm:"double null"`
	BucketConfigurationMode int                     `xorm:"default 0"`
	BucketConfiguration     []*filter20261214123341 `xorm:"json"`
	DefaultBucketID         int64                   `xorm:"bigint INDEX null"`
	DoneBucketID            int64                   `xorm:"bigint INDEX null"`
	Updated                 time.Time               `xorm:"updated not null"`
	Created                 time.Time               `xorm:"created not null"`
}

func (projectViewsBefore20261214123341) TableName() string {
	return "project_views"
}

type projectViewsAfter20261214123341 struct {
	ID                      int64 `xorm:"autoincr not null unique pk"`
	Title                   string
	ProjectID               int64
	ViewKind                int
	Filter                  *filter20261214123341 `xorm:"json"`
	Position                float64
	BucketConfigurationMode int
	DefaultBucketID         int64
	DoneBucketID            int64
	PlannerShowBusy         *bool
	Updated                 time.Time
	Created                 time.Time
}

func (projectViewsAfter20261214123341) TableName() string {
	return "project_views"
}

type projectsBefore20261214123341 struct {
	ID    int64  `xorm:"bigint autoincr not null unique pk"`
	Title string `xorm:"varchar(250) not null"`
}

func (projectsBefore20261214123341) TableName() string {
	return "projects"
}

type savedFiltersBefore20261214123341 struct {
	ID    int64  `xorm:"bigint autoincr not null unique pk"`
	Title string `xorm:"varchar(250) not null"`
}

func (savedFiltersBefore20261214123341) TableName() string {
	return "saved_filters"
}

func TestAddPlannerViews20261214123341(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	views, projects, filters := projectViewsBefore20261214123341{}, projectsBefore20261214123341{}, savedFiltersBefore20261214123341{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(views, projects, filters))
	})
	require.NoError(t, x.DropTables(views, projects, filters))
	require.NoError(t, x.Sync2(views, projects, filters))

	_, err = x.Insert([]*projectsBefore20261214123341{
		{ID: 1, Title: "default views"},
		{ID: 2, Title: "custom positions"},
		{ID: 3, Title: "no views"},
		{ID: 4, Title: "already has a planner"},
	})
	require.NoError(t, err)
	_, err = x.Insert([]*savedFiltersBefore20261214123341{
		{ID: 1, Title: "filter"},
		{ID: 2, Title: "filter with planner"},
	})
	require.NoError(t, err)

	created := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	view := func(projectID int64, kind int, position float64) *projectViewsBefore20261214123341 {
		return &projectViewsBefore20261214123341{Title: "view", ProjectID: projectID, ViewKind: kind, Position: position, Created: created, Updated: created}
	}
	_, err = x.Insert([]*projectViewsBefore20261214123341{
		view(1, 0, 100), view(1, 1, 200), view(1, 2, 300), view(1, 3, 400),
		view(2, 3, 1234.5), view(2, 0, 50),
		view(4, 0, 100), view(4, projectViewKindPlanner20261214123341, 150),
		// Saved filter 1 is project -2, saved filter 2 is project -3.
		view(-2, 0, 100), view(-2, 3, 400),
		view(-3, projectViewKindPlanner20261214123341, 500),
	})
	require.NoError(t, err)

	before := tableMeta20261207095036(t, x, "project_views")
	require.NotEmpty(t, before.Indexes)

	require.NoError(t, addPlannerViews20261214123341(x))

	after := tableMeta20261207095036(t, x, "project_views")
	for _, column := range before.ColumnsSeq() {
		require.NotNilf(t, after.GetColumn(column), "migration dropped project_views.%s", column)
	}
	require.NotNil(t, after.GetColumn("planner_show_busy"))
	for indexName, index := range before.Indexes {
		preserved, found := after.Indexes[indexName]
		require.Truef(t, found, "migration dropped index %s on project_views", indexName)
		require.Equal(t, index.Type, preserved.Type)
		require.Equal(t, index.Cols, preserved.Cols)
	}

	// Running it again must not add a second planner view anywhere.
	require.NoError(t, addPlannerViews20261214123341(x))

	planners := []*projectViewsAfter20261214123341{}
	require.NoError(t, x.Where("view_kind = ?", projectViewKindPlanner20261214123341).OrderBy("project_id desc").Find(&planners))

	positions := map[int64]float64{}
	for _, p := range planners {
		_, duplicate := positions[p.ProjectID]
		require.Falsef(t, duplicate, "project %d got more than one planner view", p.ProjectID)
		positions[p.ProjectID] = p.Position
	}
	assert.Equal(t, map[int64]float64{
		1:  500,
		2:  1334.5,
		3:  100,
		4:  150, // untouched
		-2: 500,
		-3: 500, // untouched
	}, positions)

	for _, p := range planners {
		if p.ProjectID == 4 || p.ProjectID == -3 {
			continue
		}
		assert.Equal(t, "Planner", p.Title, "project %d", p.ProjectID)
		assert.Equal(t, 0, p.BucketConfigurationMode, "project %d", p.ProjectID)
		assert.Nil(t, p.Filter, "project %d", p.ProjectID)
		assert.Nil(t, p.PlannerShowBusy, "project %d", p.ProjectID)
		assert.Zero(t, p.DefaultBucketID, "project %d", p.ProjectID)
		assert.Zero(t, p.DoneBucketID, "project %d", p.ProjectID)
		assert.WithinDuration(t, time.Now(), p.Created, time.Minute, "project %d", p.ProjectID)
		assert.WithinDuration(t, time.Now(), p.Updated, time.Minute, "project %d", p.ProjectID)
	}

	total, err := x.Count(&projectViewsAfter20261214123341{})
	require.NoError(t, err)
	assert.Equal(t, int64(11+4), total)
}
