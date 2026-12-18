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
	"strconv"
	"strings"
	"time"

	"code.vikunja.io/api/pkg/log"
	"code.vikunja.io/api/pkg/models"
	"code.vikunja.io/api/pkg/richtext"
	"code.vikunja.io/api/pkg/user"
	"code.vikunja.io/api/pkg/utils"

	"github.com/asaskevich/govalidator"
)

// DateFormat is the caldav date format
const DateFormat = `20060102T150405`

// escapeICalText escapes a string for use inside an RFC 5545 §3.3.11 TEXT
// property value. Backslash MUST be replaced first so the backslashes this
// function inserts are not themselves re-escaped.
func escapeICalText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, "\n", `\n`)
	s = strings.ReplaceAll(s, `;`, `\;`)
	s = strings.ReplaceAll(s, `,`, `\,`)
	return s
}

// Todo holds a single VTODO
type Todo struct {
	// Required
	Timestamp time.Time
	UID       string

	// Optional
	Summary     string
	Description string
	Done        bool
	Completed   time.Time
	Organizer   *user.User
	Priority    int64 // 0-9, 1 is highest
	Relations   []Relation
	Color       string
	Categories  []string
	Start       time.Time
	End         time.Time
	DueDate     time.Time
	RepeatAfter int64
	RepeatMode  models.TaskRepeatMode
	// The calendar repeat; when RepeatUnit is empty RepeatAfter and RepeatMode are used.
	RepeatUnit     models.RepeatUnit
	RepeatInterval int64
	// RepeatWeekdays is the resolved weekday mask of a weekday repeat.
	RepeatWeekdays  int
	RepeatAnchorDay int
	// RepeatLocation is the time zone the repeat counts days in, its creator's; nil is UTC.
	RepeatLocation *time.Location
	Alarms         []Alarm

	Created time.Time
	Updated time.Time // last-mod
}

// TodoDates are shared with the time-range filter, so a query matches what clients see.
type TodoDates struct {
	Start     time.Time
	End       time.Time
	Due       time.Time
	Completed time.Time
	Created   time.Time
	Repeats   bool
}

// Duration is how a VTODO carries the end: it has no DTEND, and DURATION excludes DUE.
func (d TodoDates) Duration() time.Duration {
	if d.Start.IsZero() || !d.Due.IsZero() || !d.End.After(d.Start) {
		return 0
	}
	return d.End.Sub(d.Start)
}

func TaskDates(t *models.Task) TodoDates {
	return todoDates(taskTodo(t))
}

func todoDates(t *Todo) TodoDates {
	rendered := func(at time.Time) time.Time {
		if at.Unix() > 0 {
			return at
		}
		return time.Time{}
	}
	dates := TodoDates{
		Start:   rendered(t.Start),
		End:     rendered(t.End),
		Due:     rendered(t.DueDate),
		Created: rendered(t.Created),
		Repeats: repeatRule(t) != "",
	}
	// A reopened repeating task keeps done_at; a COMPLETED would have clients complete it again.
	if t.Done {
		dates.Completed = rendered(t.Completed)
	}
	return dates
}

// Overlaps is RFC 4791 §9.9's VTODO table; an end after the start stands in for DTSTART+DURATION.
func (d TodoDates) Overlaps(start, end time.Time) bool {
	if d.Repeats {
		// Not expanded: a series matches every range ending after its first instance, a superset the client narrows down.
		start = time.Time{}
	}
	atMost := func(a, b time.Time) bool { return !a.After(b) }
	hasStart, hasDue := !d.Start.IsZero(), !d.Due.IsZero()
	hasCompleted, hasCreated := !d.Completed.IsZero(), !d.Created.IsZero()

	switch {
	case d.Duration() > 0:
		return atMost(start, d.End) && (end.After(d.Start) || atMost(d.End, end))
	case hasStart && hasDue:
		return (start.Before(d.Due) || atMost(start, d.Start)) && (end.After(d.Start) || atMost(d.Due, end))
	case hasStart:
		return atMost(start, d.Start) && end.After(d.Start)
	case hasDue:
		return start.Before(d.Due) && atMost(d.Due, end)
	case hasCompleted && hasCreated:
		return (atMost(start, d.Created) || atMost(start, d.Completed)) && (atMost(d.Created, end) || atMost(d.Completed, end))
	case hasCompleted:
		return atMost(start, d.Completed) && atMost(d.Completed, end)
	case hasCreated:
		return end.After(d.Created)
	}
	return true
}

// Alarm holds infos about an alarm from a caldav event
type Alarm struct {
	Time        time.Time
	Duration    time.Duration
	RelativeTo  models.ReminderRelation
	Description string
}

type Relation struct {
	Type models.RelationKind
	UID  string
}

// Config is the caldav calendar config
type Config struct {
	Name   string
	ProdID string
	Color  string
}

// AppleColor returns #RRGGBBFF, or "". Non-hex chars are dropped so a crafted
// color cannot inject iCal properties via CR/LF.
func AppleColor(color string) string {
	color = strings.TrimPrefix(color, "#")

	var b strings.Builder
	b.Grow(len(color))
	for _, r := range color {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F') {
			b.WriteRune(r)
		}
	}
	color = b.String()
	if color == "" {
		return ""
	}

	return "#" + color + "FF"
}

// ParseAppleColor reads #RRGGBB or #RRGGBBAA as six hex digits.
func ParseAppleColor(value string) (hex string, ok bool) {
	hex = strings.TrimPrefix(strings.TrimSpace(value), "#")
	if (len(hex) != 6 && len(hex) != 8) || !govalidator.IsHexadecimal(hex) {
		return "", false
	}
	return hex[:6], true
}

func getCaldavColor(color string) (caldavcolor string) {
	color = AppleColor(color)
	if color == "" {
		return ""
	}

	return `
X-APPLE-CALENDAR-COLOR:` + color + `
X-OUTLOOK-COLOR:` + color + `
X-FUNAMBOL-COLOR:` + color + `
COLOR:` + color
}

func formatDuration(duration time.Duration) string {
	seconds := int64(duration.Seconds())
	hours := seconds / 3600
	minutes := (seconds % 3600) / 60
	seconds %= 60

	return strconv.FormatInt(hours, 10) + `H` +
		strconv.FormatInt(minutes, 10) + `M` +
		strconv.FormatInt(seconds, 10) + `S`
}

func getRruleFromInterval(interval int64) (freq string, newInterval int64) {
	const (
		minute = 60
		hour   = minute * 60
		day    = hour * 24
		week   = day * 7
	)

	switch {
	case interval%week == 0:
		return "WEEKLY", interval / week
	case interval%day == 0:
		return "DAILY", interval / day
	case interval%hour == 0:
		return "HOURLY", interval / hour
	case interval%minute == 0:
		return "MINUTELY", interval / minute
	default:
		return "SECONDLY", interval
	}
}

// repeatRule is the RRULE value for the todo's repeat, or empty if it does not repeat.
func repeatRule(t *Todo) string {
	if t.RepeatUnit == models.RepeatUnitNone {
		switch {
		case t.RepeatMode == models.TaskRepeatModeMonth:
			return "FREQ=MONTHLY;BYMONTHDAY=" + t.DueDate.Format("02")
		case t.RepeatAfter > 0:
			freq, interval := getRruleFromInterval(t.RepeatAfter)
			return "FREQ=" + freq + ";INTERVAL=" + strconv.FormatInt(interval, 10)
		}
		return ""
	}

	interval := ";INTERVAL=" + strconv.FormatInt(max(t.RepeatInterval, 1), 10)
	switch t.RepeatUnit {
	case models.RepeatUnitSecond:
		return "FREQ=SECONDLY" + interval
	case models.RepeatUnitMinute:
		return "FREQ=MINUTELY" + interval
	case models.RepeatUnitHour:
		return "FREQ=HOURLY" + interval
	case models.RepeatUnitDay:
		return "FREQ=DAILY" + interval
	case models.RepeatUnitWeek:
		return "FREQ=WEEKLY" + interval
	case models.RepeatUnitWeekday:
		// The repeat counts weeks from Monday on its own days, so the week start moves with them.
		offset := repeatDayOffset(t)
		weekStart := icalWeekdays[((1+offset)%7+7)%7]
		return "FREQ=WEEKLY" + interval + ";BYDAY=" + byDay(shiftWeekdays(t.RepeatWeekdays, offset)) + ";WKST=" + weekStart
	case models.RepeatUnitMonth:
		ref := todoReference(t)
		if offset := repeatDayOffset(t); offset != 0 {
			_, byDay := shiftedMonthDay(repeatDay(t, ref), offset, repeatBase(t).UTC())
			return "FREQ=MONTHLY" + interval + byDay
		}
		return "FREQ=MONTHLY" + interval + byMonthDay(t.RepeatAnchorDay, ref)
	case models.RepeatUnitYear:
		ref := todoReference(t)
		day := repeatDay(t, ref)
		if offset := repeatDayOffset(t); offset != 0 {
			base := repeatBase(t).UTC()
			own, byDay := shiftedMonthDay(day, offset, base)
			if own {
				// The date's own month and day, which RFC 5545 takes from DTSTART.
				return "FREQ=YEARLY" + interval
			}
			return "FREQ=YEARLY" + interval + ";BYMONTH=" + strconv.Itoa(int(base.Month())) + byDay
		}
		if day <= 28 || ref.IsZero() {
			// The date's own month and day, which RFC 5545 takes from DTSTART.
			return "FREQ=YEARLY" + interval
		}
		// February 29 falls back to February 28 in other years.
		return "FREQ=YEARLY" + interval + ";BYMONTH=" + strconv.Itoa(int(ref.Month())) + byMonthDay(day, ref)
	case models.RepeatUnitNone:
	}
	return ""
}

// todoReference is the date a todo's repeat follows, as in models.repeatReferenceDate,
// in the time zone the repeat counts days in.
func todoReference(t *Todo) time.Time {
	loc := t.RepeatLocation
	if loc == nil {
		loc = time.UTC
	}
	for _, d := range []time.Time{t.DueDate, t.Start, t.End} {
		if !d.IsZero() {
			return d.In(loc)
		}
	}
	return time.Time{}
}

// repeatDay is the day of month a month or year repeat lands on, in its own time zone.
func repeatDay(t *Todo, ref time.Time) int {
	if t.RepeatAnchorDay >= 1 && t.RepeatAnchorDay <= 31 {
		return t.RepeatAnchorDay
	}
	if ref.IsZero() {
		return 0
	}
	return ref.Day()
}

// repeatBase is the date clients expand the RRULE from: DTSTART, or DUE without one.
func repeatBase(t *Todo) time.Time {
	if t.Start.Unix() > 0 {
		return t.Start
	}
	return t.DueDate
}

// shiftedMonthDay names the day of month clients land on when the date they
// expand from (base, in UTC) lies offset days after the repeat's own day.
//
// A repeat day up to the 28th exists in every month, so the shifted day is
// exact: the same number later in the month, or counted back from the end of
// the month before (the 1st seen a day early is the last day, BYMONTHDAY=-1).
// own is true when that is simply base's own day, which needs no BY part.
//
// Later days fall back to the month's last day in shorter months, and the
// shifted day follows a month boundary no RRULE can express. The closest is
// base's own day with the same fallback: at most a day off in short months,
// where a bare rule would skip those months altogether.
func shiftedMonthDay(day, offset int, base time.Time) (own bool, byDay string) {
	shifted := day + offset
	switch {
	case day >= 1 && day <= 28 && shifted >= 1 && shifted <= 28:
		return true, ";BYMONTHDAY=" + strconv.Itoa(shifted)
	case day >= 1 && day <= 28 && shifted < 1 && shifted > -28:
		return false, ";BYMONTHDAY=" + strconv.Itoa(shifted-1)
	}
	return base.Day() <= 28, byMonthDay(base.Day(), base)
}

// repeatDayOffset is how many days the date clients expand the RRULE from lies
// after the repeat's reference date. Clients expand from DTSTART, or from DUE
// without one, as written: in UTC. The BY* parts name days of the reference date
// in the creator's time zone, which can be another day in UTC, and DTSTART can
// be the start date while the repeat follows the due date.
func repeatDayOffset(t *Todo) int {
	ref := todoReference(t)
	base := repeatBase(t)
	if ref.IsZero() || base.Unix() <= 0 {
		return 0
	}
	civil := func(at time.Time) time.Time {
		y, m, d := at.Date()
		return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	}
	return int(civil(base.UTC()).Sub(civil(ref)) / (24 * time.Hour))
}

// shiftWeekdays moves every day of a weekday mask by days, wrapping around the week.
func shiftWeekdays(mask, days int) int {
	mask &= models.WeekdayMaskAll
	if mask == 0 {
		mask = models.DefaultWorkDays
	}
	days = (days%7 + 7) % 7
	return (mask<<days | mask>>(7-days)) & models.WeekdayMaskAll
}

// byMonthDay names the day of month a repeat lands on. Days after the 28th fall
// back to the month's last day when it is shorter: the last of 28 to day that
// the month has.
func byMonthDay(day int, ref time.Time) string {
	if day < 1 || day > 31 {
		if ref.IsZero() {
			return ""
		}
		day = ref.Day()
	}
	if day <= 28 {
		return ";BYMONTHDAY=" + strconv.Itoa(day)
	}
	days := make([]string, 0, day-27)
	for d := 28; d <= day; d++ {
		days = append(days, strconv.Itoa(d))
	}
	return ";BYMONTHDAY=" + strings.Join(days, ",") + ";BYSETPOS=-1"
}

var icalWeekdays = [...]string{"SU", "MO", "TU", "WE", "TH", "FR", "SA"}

// byDay lists the days of a weekday mask, starting on Monday.
func byDay(mask int) string {
	if mask&models.WeekdayMaskAll == 0 {
		mask = models.DefaultWorkDays
	}
	days := make([]string, 0, 7)
	for i := 1; i <= 7; i++ {
		day := i % 7
		if mask&(1<<day) != 0 {
			days = append(days, icalWeekdays[day])
		}
	}
	return strings.Join(days, ",")
}

// ParseTodos returns a caldav vcalendar string with todos.
func ParseTodos(config *Config, todos []*Todo) string {
	var b strings.Builder
	b.WriteString(`BEGIN:VCALENDAR
VERSION:2.0
X-PUBLISHED-TTL:PT4H
X-WR-CALNAME:` + escapeICalText(config.Name) + `
PRODID:-//` + config.ProdID + `//EN` + getCaldavColor(config.Color))

	for _, t := range todos {
		if t.UID == "" {
			t.UID = makeCalDavTimeFromTimeStamp(t.Timestamp) + utils.Sha256(t.Summary)
		}

		b.WriteString(`
BEGIN:VTODO
UID:` + escapeICalText(t.UID) + `
DTSTAMP:` + makeCalDavTimeFromTimeStamp(t.Timestamp) + `
SUMMARY:` + escapeICalText(t.Summary) + getCaldavColor(t.Color))

		dates := todoDates(t)
		if !dates.Start.IsZero() {
			b.WriteString(`
DTSTART:` + makeCalDavTimeFromTimeStamp(dates.Start))
		}
		if duration := dates.Duration(); duration > 0 {
			b.WriteString(`
DURATION:PT` + formatDuration(duration))
		}
		if t.Description != "" {
			// CalDAV clients show plain text, so emit markdown. On the near-impossible
			// conversion error, log it and keep the stored value (GetContent can't
			// return an error) rather than drop the description.
			description, err := richtext.HTMLToMarkdown(t.Description)
			if err != nil {
				log.Errorf("[CALDAV] Failed to convert description to markdown for task %q: %v", t.UID, err)
				description = t.Description
			}
			if description != "" {
				b.WriteString(`
DESCRIPTION:` + escapeICalText(description))
			}
		}
		if !dates.Completed.IsZero() {
			b.WriteString(`
COMPLETED:` + makeCalDavTimeFromTimeStamp(dates.Completed))
		}
		if t.Done {
			b.WriteString(`
STATUS:COMPLETED`)
		} else {
			b.WriteString(`
STATUS:NEEDS-ACTION`)
		}
		if t.Organizer != nil {
			b.WriteString(`
ORGANIZER;CN=:` + escapeICalText(t.Organizer.Username))
		}

		if !dates.Due.IsZero() {
			b.WriteString(`
DUE:` + makeCalDavTimeFromTimeStamp(dates.Due))
		}

		if !dates.Created.IsZero() {
			b.WriteString(`
CREATED:` + makeCalDavTimeFromTimeStamp(dates.Created))
		}

		if t.Priority != 0 {
			b.WriteString(`
PRIORITY:` + strconv.Itoa(mapPriorityToCaldav(t.Priority)))
		}

		if rule := repeatRule(t); rule != "" {
			b.WriteString(`
RRULE:` + rule)
		}

		if len(t.Categories) > 0 {
			escapedCategories := make([]string, len(t.Categories))
			for i, c := range t.Categories {
				escapedCategories[i] = escapeICalText(c)
			}
			b.WriteString(`
CATEGORIES:` + strings.Join(escapedCategories, ","))
		}

		b.WriteString(`
LAST-MODIFIED:` + makeCalDavTimeFromTimeStamp(t.Updated))
		writeAlarms(&b, t.Alarms, t.Summary)
		writeRelations(&b, t.Relations)
		b.WriteString(`
END:VTODO`)
	}

	b.WriteString(`
END:VCALENDAR`) // Need a line break

	return b.String()
}

func writeAlarms(b *strings.Builder, alarms []Alarm, taskDescription string) {
	escapedTaskDescription := escapeICalText(taskDescription)
	for _, a := range alarms {
		description := escapedTaskDescription
		if a.Description != "" {
			description = escapeICalText(a.Description)
		}

		b.WriteString(`
BEGIN:VALARM`)
		switch a.RelativeTo {
		case models.ReminderRelationStartDate:
			b.WriteString(`
TRIGGER;RELATED=START:` + makeCalDavDuration(a.Duration))
		case models.ReminderRelationEndDate, models.ReminderRelationDueDate:
			b.WriteString(`
TRIGGER;RELATED=END:` + makeCalDavDuration(a.Duration))
		default:
			b.WriteString(`
TRIGGER;VALUE=DATE-TIME:` + makeCalDavTimeFromTimeStamp(a.Time))
		}
		b.WriteString(`
ACTION:DISPLAY
DESCRIPTION:`)
		b.WriteString(description)
		b.WriteString(`
END:VALARM`)
	}
}

func writeRelations(b *strings.Builder, relations []Relation) {
	for _, r := range relations {
		switch r.Type {
		case models.RelationKindParenttask:
			b.WriteString(`
RELATED-TO;RELTYPE=PARENT:`)
		case models.RelationKindSubtask:
			b.WriteString(`
RELATED-TO;RELTYPE=CHILD:`)
		case models.RelationKindUnknown,
			models.RelationKindRelated,
			models.RelationKindDuplicateOf,
			models.RelationKindDuplicates,
			models.RelationKindBlocking,
			models.RelationKindBlocked,
			models.RelationKindPreceeds,
			models.RelationKindFollows,
			models.RelationKindCopiedFrom,
			models.RelationKindCopiedTo:
			continue
		default:
			b.WriteString(`
RELATED-TO:`)
		}

		b.WriteString(escapeICalText(r.UID))
	}
}

func makeCalDavTimeFromTimeStamp(ts time.Time) (caldavtime string) {
	return ts.In(time.UTC).Format(DateFormat) + "Z"
}

func makeCalDavDuration(duration time.Duration) (caldavtime string) {
	if duration < 0 {
		duration = duration.Abs()
		caldavtime = "-"
	}
	caldavtime += "PT" + strings.ToUpper(duration.Truncate(time.Millisecond).String())
	return
}
