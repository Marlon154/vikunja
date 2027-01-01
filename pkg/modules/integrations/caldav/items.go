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

// readEvents adds the events which start in the period, and the known ones also after it.
func (r *itemReader) readEvents(data []string, now time.Time, until time.Time, known map[string]bool, result *models.IntegrationFetchResult) error {
	for _, event := range readItems(data, componentEvent) {
		if event.HasProperty(ics.ComponentPropertyRrule) || event.HasProperty(ics.ComponentPropertyRdate) {
			return configError(errNotExpanded)
		}
		task, err := r.eventTask(event)
		switch {
		case isDone(event):
			if id := itemID(event); id != "" {
				result.Finished = append(result.Finished, id)
			}
		case err != nil:
			keepUnreadable(event, err, result)
		case !task.EndDate.After(now):
			// The search for known events starts in the future.
			if known == nil {
				result.Finished = append(result.Finished, task.ID)
			}
		case !r.isVisible(event):
			result.Kept = append(result.Kept, task.ID)
		case task.StartDate.Before(until) || known[task.ID]:
			result.Tasks = append(result.Tasks, task)
		}
	}
	return nil
}

func (r *itemReader) readTasks(data []string, result *models.IntegrationFetchResult) {
	for _, todo := range readItems(data, componentTask) {
		// Apps move the date of a recurring task when it is completed. Changes to later repetitions, which
		// are separate items with the same uid, don't matter until then.
		if todo.HasProperty(ics.ComponentPropertyRecurrenceId) || isDone(todo) {
			continue
		}
		task, err := r.todoTask(todo)
		switch {
		case err != nil:
			keepUnreadable(todo, err, result)
		case !r.isVisible(todo):
			result.Kept = append(result.Kept, task.ID)
		default:
			result.Tasks = append(result.Tasks, task)
		}
	}
}

// calendarItem is an event or a task of the calendar.
type calendarItem struct {
	ics.ComponentBase
	// Why the item can't be read, nil if it can.
	broken error
}

var errIncomplete = errors.New("it is incomplete")

// readItems returns all items of a kind. Unlike the parser for whole calendars, it goes on after something broken or
// too long, because servers send all events of a series as one calendar.
func readItems(data []string, kind string) []*calendarItem {
	items := []*calendarItem{}
	for _, content := range data {
		var item *calendarItem
		// Items contain others, like alarms.
		nested := 0
		stream := ics.NewCalendarStream(strings.NewReader(content))
		for {
			line, _, err := stream.ReadLine()
			if line != nil && *line != "" && !isAttachment(*line) {
				property, lineErr := parseLine(*line)
				switch {
				case lineErr != nil:
					if item != nil && nested == 0 {
						item.broken = lineErr
					}
				case strings.EqualFold(property.IANAToken, "BEGIN") && strings.EqualFold(property.Value, kind):
					item = &calendarItem{broken: errIncomplete}
					items = append(items, item)
					nested = 0
				case item == nil:
				case strings.EqualFold(property.IANAToken, "BEGIN"):
					nested++
				case strings.EqualFold(property.IANAToken, "END") && nested > 0:
					nested--
				case strings.EqualFold(property.IANAToken, "END"):
					if errors.Is(item.broken, errIncomplete) {
						item.broken = nil
					}
					item = nil
				case nested == 0:
					item.Properties = append(item.Properties, ics.IANAProperty{BaseProperty: *property})
				}
			}
			if err != nil {
				// The end, reading a string has no other errors.
				break
			}
		}
	}
	return items
}

// isAttachment finds what is not imported, but often longer than the limit for a line.
func isAttachment(line ics.ContentLine) bool {
	const name = "ATTACH"
	return len(line) > len(name) && strings.EqualFold(string(line[:len(name)]), name) && strings.ContainsRune(":;", rune(line[len(name)]))
}

func parseLine(line ics.ContentLine) (*ics.BaseProperty, error) {
	if err := caldav.CheckVCalendarLimits(string(line)); err != nil {
		return nil, err
	}
	property, err := ics.ParseProperty(line)
	if err != nil || property == nil {
		// The error of the parser quotes the line, which can be private.
		return nil, errors.New("it is not valid iCalendar data")
	}
	return property, nil
}

// A single broken item must not stop the import, everyone who sends an invitation can create one. But it still exists,
// so its task must not be completed.
func keepUnreadable(item *calendarItem, err error, result *models.IntegrationFetchResult) {
	log.Warningf("[CalDAV Integration] Skipped an item which can't be read: %s", err)
	if id := itemID(item); id != "" {
		result.Kept = append(result.Kept, id)
	}
}

func (r *itemReader) isVisible(item *calendarItem) bool {
	class := strings.ToUpper(text(item, ics.ComponentPropertyClass))
	return class == "" || class == "PUBLIC" || r.includePrivate
}

// The sync completes the tasks of done items like those of deleted ones.
func isDone(item *calendarItem) bool {
	switch strings.ToUpper(text(item, ics.ComponentPropertyStatus)) {
	case "CANCELLED", "COMPLETED":
		return true
	case "":
		return item.HasProperty(ics.ComponentPropertyCompleted)
	}
	return false
}

// itemID is empty for items without a uid.
func itemID(item *calendarItem) string {
	uid := text(item, ics.ComponentPropertyUniqueId)
	if uid == "" {
		return ""
	}
	// Tells the events of a series apart, also when one of them is moved.
	if occurrence := text(item, ics.ComponentPropertyRecurrenceId); occurrence != "" {
		uid += " " + occurrence
	}
	// Uids have no maximum length.
	return utils.Sha256Hex(uid)
}

func (r *itemReader) eventTask(item *calendarItem) (*models.ExternalTask, error) {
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

func (r *itemReader) todoTask(item *calendarItem) (*models.ExternalTask, error) {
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

func (r *itemReader) baseTask(item *calendarItem) (*models.ExternalTask, error) {
	if item.broken != nil {
		return nil, item.broken
	}
	id := itemID(item)
	if id == "" {
		return nil, errors.New("it has no uid")
	}

	title := text(item, ics.ComponentPropertySummary)
	if title == "" {
		title = untitledItem
	}
	link := webURL(text(item, ics.ComponentPropertyUrl))
	return &models.ExternalTask{
		ID:    id,
		URL:   link,
		Title: title,
		Description: plainTextToMarkdown(
			text(item, ics.ComponentPropertyLocation),
			link,
			text(item, ics.ComponentPropertyDescription),
		),
	}, nil
}

func text(item *calendarItem, property ics.ComponentProperty) string {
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

func (r *itemReader) date(item *calendarItem, property ics.ComponentProperty) (date time.Time, wholeDay bool, err error) {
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

func (r *itemReader) endDate(item *calendarItem, property ics.ComponentProperty, start time.Time) (time.Time, error) {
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
