package main

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// What whoever keeps the books has to do by a day and notes themselves, once or every year, beside what BONFIRE finds on its
// own. It is one list for the installation and changes nothing in the books. The overview of the cashbook whose year runs
// shows it, and the page makes a file for the calendar of a phone, which then reminds (web/own-tasks.js): BONFIRE sends
// nothing.

const (
	mostTask  = 200
	mostTasks = 200
	// One that was ticked off can be taken up again for so many days.
	tasksKept = "30"
	// openTask is one that waits; a yearly one ticked off waits for the next year from the day after.
	openTask = "(done_on IS NULL OR yearly AND done_on<" + viennaDay + ")"
	// pastTask was ticked off before today.
	pastTask = "(NOT yearly AND done_on IS NOT NULL AND done_on<" + viennaDay + ")"
)

// ownTask is due by a day. Done is the day it was ticked off, and for a yearly one only that same day: Due is the year after
// then.
type ownTask struct {
	ID, Task, Due string
	Yearly        bool
	Done          string
	Revision      int64
}

// taskList is the list after so many changes, each a line in the log: of two lists the one after more of them is newer.
type taskList struct {
	Changes int64
	Tasks   []ownTask
}

// ownTasks gives them by the day they are due, and then those ticked off before today. One ticked off today keeps its place.
// A single statement reads them and counts the changes, so that the two belong together.
func ownTasks(ctx context.Context, tx pgx.Tx) (list taskList, err error) {
	err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM audit
			WHERE action IN ('Aufgabe eingetragen','Aufgabe geändert','Aufgabe erledigt','Aufgabe wieder offen','Aufgabe gelöscht')),
		coalesce(jsonb_agg(jsonb_build_object('ID',id,'Task',task,'Due',due,'Yearly',yearly,'Done',CASE WHEN `+openTask+` THEN '' ELSE done_on::text END,'Revision',revision)
			ORDER BY `+pastTask+`,CASE WHEN `+pastTask+` THEN done_on END DESC,CASE WHEN `+openTask+` THEN due ELSE done_due END,recorded_at,id),'[]')
		FROM own_tasks WHERE `+openTask+` OR done_on>=`+viennaDay+`-`+tasksKept).Scan(&list.Changes, &list.Tasks)
	return list, err
}

// pruneTasks deletes what was ticked off long ago.
func (a *app) pruneTasks(ctx context.Context) error {
	_, err := a.db.Exec(ctx, "DELETE FROM own_tasks WHERE NOT yearly AND done_on<"+viennaDay+"-"+tasksKept)
	return err
}

// taskRequest notes a task or changes it. Step: "done" ticks it off, "open" takes that back, "gone" deletes it.
type taskRequest struct {
	Event, ID, Task, Due, Step string
	Yearly                     bool
	Revision                   int64
}

// What a step does to a task, and the line of the log.
var taskSteps = map[string]struct{ change, action string }{
	"": {"UPDATE own_tasks SET task=$3,due=$4::date,yearly=$5,done_on=NULL,done_due=NULL,revision=revision+1 WHERE id=$1 AND revision=$2 AND " + openTask, "Aufgabe geändert"},
	// A yearly one is due again in the first year after this that its day is still to come.
	"done": {`UPDATE own_tasks SET done_on=` + viennaDay + `,done_due=due,revision=revision+1,due=CASE WHEN yearly THEN
			(SELECT min(due+make_interval(years=>n))::date FROM generate_series(1,200) n WHERE due+make_interval(years=>n)>` + viennaDay + `) ELSE due END
		WHERE id=$1 AND revision=$2 AND ` + openTask, "Aufgabe erledigt"},
	"open": {"UPDATE own_tasks SET due=done_due,done_on=NULL,done_due=NULL,revision=revision+1 WHERE id=$1 AND revision=$2 AND NOT " + openTask, "Aufgabe wieder offen"},
	"gone": {"DELETE FROM own_tasks WHERE id=$1 AND revision=$2", "Aufgabe gelöscht"},
}

// keepTask notes what is to be done, changes it, ticks it off or deletes it, and answers with the list as it is then.
func (a *app) keepTask(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q taskRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Task = trimmed(q.Task)
	_, known := taskSteps[q.Step]
	switch {
	case !idPattern.MatchString(q.ID) || !known:
		return nil, fail("Invalid input.")
	case q.Step != "":
	case chars(q.Task) < 3 || chars(q.Task) > mostTask:
		return nil, fail("Say what is to be done (3–200 characters).")
	case !date(q.Due) || q.Due < "2000" || q.Due >= "2100":
		return nil, fail("Choose the day it has to be done by.")
	case q.Yearly && strings.HasSuffix(q.Due, "-02-29"):
		return nil, fail("Most years have no 29 February. Choose the day before or after.")
	}
	var tasks taskList
	_, err := a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) (err error) {
		if err = keptWhereItRuns(ctx, tx, d.Event); err != nil {
			return err
		}
		if err = q.keep(ctx, tx, d); err != nil {
			return err
		}
		tasks, err = ownTasks(ctx, tx)
		return err
	})
	if err != nil {
		return nil, err
	}
	return map[string]taskList{"tasks": tasks}, nil
}

func (q taskRequest) keep(ctx context.Context, tx pgx.Tx, d device) error {
	step, with := taskSteps[q.Step], []any{q.ID, q.Revision}
	if q.Step == "" {
		with = append(with, q.Task, q.Due, q.Yearly)
		if q.Revision == 0 {
			// One ticked off is on the list as well: it can be taken up again, and a yearly one waits for its next year.
			var full bool
			if err := tx.QueryRow(ctx, "SELECT count(*)>=$1 FROM own_tasks WHERE id<>$2", mostTasks, q.ID).Scan(&full); err != nil {
				return err
			}
			if full {
				return problem{409, "The list holds at most 200 tasks."}
			}
			step.change, step.action = "INSERT INTO own_tasks(id,revision,task,due,yearly) SELECT $1::uuid,$2+1,$3,$4::date,$5 WHERE NOT "+onceListed+" ON CONFLICT (id) DO NOTHING", "Aufgabe eingetragen"
		}
	}
	tag, err := tx.Exec(ctx, step.change, with...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return requestNoted(ctx, tx, d.Event, d.User, step.action, q.ID)
	}
	// Sent again after an answer that got lost, be it on the next day, the step was made already.
	var made bool
	err = tx.QueryRow(ctx, `SELECT revision=$2+1 AND CASE $3 WHEN '' THEN done_on IS NULL AND task=$4 AND due::text=$5 AND yearly=$6 WHEN 'done' THEN done_on IS NOT NULL WHEN 'open' THEN done_on IS NULL ELSE false END
		FROM own_tasks WHERE id=$1`, q.ID, q.Revision, q.Step, q.Task, q.Due, q.Yearly).Scan(&made)
	if errors.Is(err, pgx.ErrNoRows) {
		made, err = q.Step == "gone", nil
	}
	if err == nil && !made {
		err = listStale
	}
	return err
}
