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
	"code.vikunja.io/api/pkg/web"

	"github.com/ganigeorgiev/fexpr"
)

// Link shares don't see places, so a filter must not tell them which tasks have one either.
// Filters a member saved in a view still work for them: what a view shows is the member's choice.

func filterUsesPlaces(filter string) (bool, error) {
	if filter == "" {
		return false, nil
	}

	filter, err := prepareFilterForParsing(filter)
	if err != nil {
		return false, err
	}
	groups, err := fexpr.Parse(filter)
	if err != nil {
		return false, &ErrInvalidFilterExpression{
			Expression:      filter,
			ExpressionError: err,
		}
	}
	return expressionUsesPlaces(groups), nil
}

func expressionUsesPlaces(groups []fexpr.ExprGroup) bool {
	for _, group := range groups {
		switch item := group.Item.(type) {
		case fexpr.Expr:
			if item.Left.Literal == taskPropertyPlaces {
				return true
			}
		case []fexpr.ExprGroup:
			if expressionUsesPlaces(item) {
				return true
			}
		}
	}
	return false
}

// Has to run on the filter of the request alone. Merged with that of the view, nobody can tell who
// asked for what, and an unbalanced ")" in the request would even parse.
func rejectPlacesFilterFromLinkShare(a web.Auth, filter string) error {
	if _, isLinkShare := a.(*LinkSharing); !isLinkShare {
		return nil
	}

	usesPlaces, err := filterUsesPlaces(filter)
	if err != nil {
		return err
	}
	if usesPlaces {
		return ErrInvalidTaskField{TaskField: taskPropertyPlaces}
	}
	return nil
}

// With nulls included, the member's filter "places = 1" also matches tasks without any place.
func (tf *TaskCollection) ignoreNullsForPlacesOfMembers(a web.Auth, viewFilter string) error {
	if _, isLinkShare := a.(*LinkSharing); !isLinkShare || !tf.FilterIncludeNulls {
		return nil
	}

	usesPlaces, err := filterUsesPlaces(viewFilter)
	if usesPlaces {
		tf.FilterIncludeNulls = false
	}
	return err
}

type savedViewFilter struct {
	filter       string
	includeNulls bool
}

func (pv *ProjectView) savedFilters() []savedViewFilter {
	filters := []savedViewFilter{}
	add := func(collection *TaskCollection) {
		if collection != nil {
			filters = append(filters, savedViewFilter{
				filter:       collection.Filter,
				includeNulls: collection.FilterIncludeNulls,
			})
		}
	}

	add(pv.Filter)
	// Also when buckets are manual: the configuration is stored and used once the mode changes.
	for _, bucket := range pv.BucketConfiguration {
		if bucket != nil {
			add(bucket.Filter)
		}
	}
	return filters
}

// Filters which are already in the view pass, or a link share could not even rename a view a member filtered by place.
func (pv *ProjectView) rejectNewPlacesFiltersFromLinkShare(a web.Auth, oldView *ProjectView) error {
	if _, isLinkShare := a.(*LinkSharing); !isLinkShare {
		return nil
	}

	known := map[savedViewFilter]bool{}
	for _, filter := range oldView.savedFilters() {
		known[filter] = true
	}
	for _, filter := range pv.savedFilters() {
		if known[filter] {
			continue
		}
		if err := rejectPlacesFilterFromLinkShare(a, filter.filter); err != nil {
			return err
		}
	}
	return nil
}
