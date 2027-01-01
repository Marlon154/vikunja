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

package caldav

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/caldav"
	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/notifications"
	"code.vikunja.io/api/pkg/utils"

	ics "github.com/arran4/golang-ical"
)

const untitledItem = "CalDAV"

var errNotExpanded = errors.New("the server does not split recurring events into single ones")

// itemReader turns iCalendar data into tasks.
type itemReader struct {
	// For dates without a timezone.
	location       *time.Location
	includePrivate bool
}

func (r *itemReader) readEvents(data []string, now time.Time, until time.Time) ([]*models.ExternalTask, error) {
	tasks := []*models.ExternalTask{}
	for _, calendar := range parseCalendars(data) {
		for _, event := range calendar.Events() {
			if event.HasProperty(ics.ComponentPropertyRrule) || event.HasProperty(ics.ComponentPropertyRdate) {
				return nil, configError(errNotExpanded)
			}
			if !r.isWanted(&event.ComponentBase) {
				continue
			}
			task, err := r.eventTask(&event.ComponentBase)
			if err != nil {
				logSkipped(err)
				continue
			}
			if task.EndDate.After(now) && task.StartDate.Before(until) {
				tasks = append(tasks, task)
			}
		}
	}
	return tasks, nil
}

func (r *itemReader) readTasks(data []string) []*models.ExternalTask {
	tasks := []*models.ExternalTask{}
	for _, calendar := range parseCalendars(data) {
		for _, component := range calendar.Components {
			todo, isTodo := component.(*ics.VTodo)
			// Apps move the date of a recurring task when it is completed. Changes to later repetitions, which
			// are separate items with the same uid, don't matter until then.
			if !isTodo || todo.HasProperty(ics.ComponentPropertyRecurrenceId) || !r.isWanted(&todo.ComponentBase) {
				continue
			}
			task, err := r.todoTask(&todo.ComponentBase)
			if err != nil {
				logSkipped(err)
				continue
			}
			tasks = append(tasks, task)
		}
	}
	return tasks
}

func parseCalendars(data []string) []*ics.Calendar {
	calendars := make([]*ics.Calendar, 0, len(data))
	for _, content := range data {
		if err := caldav.CheckVCalendarLimits(content); err != nil {
			logSkipped(err)
			continue
		}
		calendar, err := ics.ParseCalendar(strings.NewReader(content))
		if err != nil {
			// The error of the parser can quote any line of a private calendar.
			logSkipped(errors.New("it is not valid iCalendar data"))
			continue
		}
		calendars = append(calendars, calendar)
	}
	return calendars
}

// A single broken item must not stop the import, everyone who sends an invitation can create one.
func logSkipped(err error) {
	log.Warningf("[CalDAV Integration] Skipped an item which can't be read: %s", err)
}

// isWanted is false for everything which is done, so the sync completes its task like the one of a deleted item.
func (r *itemReader) isWanted(item *ics.ComponentBase) bool {
	class := strings.ToUpper(text(item, ics.ComponentPropertyClass))
	if class != "" && class != "PUBLIC" && !r.includePrivate {
		return false
	}

	switch strings.ToUpper(text(item, ics.ComponentPropertyStatus)) {
	case "CANCELLED", "COMPLETED":
		return false
	case "":
		return !item.HasProperty(ics.ComponentPropertyCompleted)
	}
	return true
}

func (r *itemReader) eventTask(item *ics.ComponentBase) (*models.ExternalTask, error) {
	task, err := r.baseTask(item)
	if err != nil {
		return nil, err
	}

	start, allDay, err := r.date(item, ics.ComponentPropertyDtStart)
	if err != nil {
		return nil, err
	}
	end, err := r.endDate(item, ics.ComponentPropertyDtEnd, start)
	if err != nil {
		return nil, err
	}
	task.StartDate = start
	task.EndDate = end
	if allDay {
		if !end.After(start) {
			end = start.AddDate(0, 0, 1)
		}
		// The end is the midnight after the last day.
		task.EndDate = end.Add(-time.Minute)
	}
	// A running event is not overdue yet.
	task.DueDate = task.EndDate
	return task, nil
}

func (r *itemReader) todoTask(item *ics.ComponentBase) (*models.ExternalTask, error) {
	task, err := r.baseTask(item)
	if err != nil {
		return nil, err
	}

	if item.HasProperty(ics.ComponentPropertyDtStart) {
		task.StartDate, _, err = r.date(item, ics.ComponentPropertyDtStart)
		if err != nil {
			return nil, err
		}
	}
	switch {
	case item.HasProperty(ics.ComponentPropertyDue):
		due, wholeDay, err := r.date(item, ics.ComponentPropertyDue)
		if err != nil {
			return nil, err
		}
		if wholeDay {
			// Otherwise the task would be overdue for the whole day.
			due = due.AddDate(0, 0, 1).Add(-time.Minute)
		}
		task.DueDate = due
	case item.HasProperty(ics.ComponentPropertyDuration) && !task.StartDate.IsZero():
		task.DueDate, err = r.endDate(item, ics.ComponentPropertyDue, task.StartDate)
		if err != nil {
			return nil, err
		}
	}
	return task, nil
}

func (r *itemReader) baseTask(item *ics.ComponentBase) (*models.ExternalTask, error) {
	uid := text(item, ics.ComponentPropertyUniqueId)
	if uid == "" {
		return nil, errors.New("it has no uid")
	}
	// Tells the events of a series apart, also when one of them is moved.
	if occurrence := text(item, ics.ComponentPropertyRecurrenceId); occurrence != "" {
		uid += " " + occurrence
	}

	title := text(item, ics.ComponentPropertySummary)
	if title == "" {
		title = untitledItem
	}
	link := webURL(text(item, ics.ComponentPropertyUrl))
	return &models.ExternalTask{
		// Uids have no maximum length.
		ID:    utils.Sha256Hex(uid),
		URL:   link,
		Title: title,
		Description: plainTextToMarkdown(
			text(item, ics.ComponentPropertyLocation),
			link,
			text(item, ics.ComponentPropertyDescription),
		),
	}, nil
}

func text(item *ics.ComponentBase, property ics.ComponentProperty) string {
	found := item.GetProperty(property)
	if found == nil {
		return ""
	}
	return strings.TrimSpace(found.Value)
}

// unreadable replaces the errors of the parser, which quote the value, so nothing from a calendar ends up in the log.
func unreadable(property ics.ComponentProperty) error {
	return fmt.Errorf("its %s is missing or invalid", property)
}

func (r *itemReader) date(item *ics.ComponentBase, property ics.ComponentProperty) (date time.Time, wholeDay bool, err error) {
	value, err := item.GetTemporalProperty(property, ics.TimezoneMapper(r.timezone))
	if err != nil {
		return time.Time{}, false, unreadable(property)
	}
	date, err = value.ResolveTime(ics.WithFallbackLocation(r.location))
	if err != nil {
		return time.Time{}, false, unreadable(property)
	}
	_, wholeDay = value.(ics.CivilDate)
	return date, wholeDay, nil
}

func (r *itemReader) endDate(item *ics.ComponentBase, property ics.ComponentProperty, start time.Time) (time.Time, error) {
	if item.HasProperty(property) {
		end, _, err := r.date(item, property)
		return end, err
	}
	if !item.HasProperty(ics.ComponentPropertyDuration) {
		return start, nil
	}
	duration, err := item.GetDuration()
	if err != nil {
		return time.Time{}, unreadable(ics.ComponentPropertyDuration)
	}
	return duration.AddTo(start), nil
}

// timezone also finds the ones of Outlook, and of apps which put a prefix like /mozilla.org/20050126_1/ in front.
func (r *itemReader) timezone(id string) *time.Location {
	parts := strings.Split(strings.Trim(id, "/"), "/")
	for i := range parts {
		name := strings.Join(parts[i:], "/")
		if name == "" || name == "Local" {
			continue
		}
		if location, err := time.LoadLocation(name); err == nil {
			return location
		}
	}
	if location := ics.WindowsTimezoneToIANA(id); location != nil {
		return location
	}
	// Self-made timezones are most likely the one the user lives in.
	return r.location
}

func webURL(value string) string {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return ""
	}
	return parsed.String()
}

var linkPattern = regexp.MustCompile(`https?://[^\s<>]+`)

// plainTextToMarkdown keeps line breaks and links. Everything else is escaped, because everyone who sends an
// invitation decides what is in it.
func plainTextToMarkdown(paragraphs ...string) string {
	converted := []string{}
	for _, paragraph := range paragraphs {
		markdown := strings.Builder{}
		previous := ""
		for line := range strings.Lines(strings.TrimSpace(paragraph)) {
			line = escapeLine(strings.TrimSpace(line))
			if previous != "" && line != "" {
				// A line break inside of a paragraph.
				markdown.WriteString("\\")
			}
			markdown.WriteString("\n" + line)
			previous = line
		}
		if markdown.Len() > 0 {
			converted = append(converted, strings.TrimSpace(markdown.String()))
		}
	}
	return strings.Join(converted, "\n\n")
}

func escapeLine(line string) string {
	escaped := strings.Builder{}
	last := 0
	for _, match := range linkPattern.FindAllStringIndex(line, -1) {
		link := strings.TrimRight(line[match[0]:match[1]], `.,;:!?)]}'"`)
		escaped.WriteString(notifications.EscapeMarkdown(line[last:match[0]]))
		escaped.WriteString("<" + link + ">")
		last = match[0] + len(link)
	}
	escaped.WriteString(notifications.EscapeMarkdown(line[last:]))
	return escaped.String()
}
