// @ts-check
// What whoever keeps the books has noted to be done by a day, once or every year (server/own_tasks.go). Its lines stand in the
// list "To do" of the cashbook's overview, below what BONFIRE finds by itself: a circle ticks one off, its text opens the form,
// and the calendar beside it saves a file that the calendar of a phone takes over and reminds by (task-entry.js). BONFIRE
// itself sends nothing.
import { interfaceLanguage, spokenDay } from "./document-text.js";
import { laterDay } from "./domain.js";
import { verbatim } from "./i18n.js";
import { esc, icon, own } from "./workplace.js";

/**
 * @typedef {{ ID: string, Task: string, Due: string, Yearly: boolean, Done: string, Revision: number }} Task Done: the day it was ticked off, and empty while it waits
 * @typedef {{
 *   article: HTMLElement, tasks: () => Task[] | null, day: () => string, changes: () => (body: object) => Promise<Task[]>, count: () => void,
 *   failed: (said: string) => void, edit: (trigger: HTMLElement, task?: Task) => void, calendar: (tasks: Task[]) => void,
 * }} Page tasks: the list as last read, null where another workspace is open. changes: gives what sends a change for the cashbook and the sign-in open now,
 *   and keeps the list as it is then. count: says how many are open. failed: says why a tap came to nothing, and reads the list anew
 */

// One stands in the list from so many days before it is due, and stands out there from so many.
const ahead = 30, soon = 7;
/** The day from which one shows in the list. @param {string} due */
export const shownFrom = (due) => laterDay(due, -ahead);

/** When it is due, or that it is done. @param {Task} task @param {string} day today */
function when({ Due, Yearly, Done }, day) {
  const on = (/** @type {string} */ iso, weekday = false) => verbatim(spokenDay(iso, interfaceLanguage(), iso.slice(0, 4) !== day.slice(0, 4), weekday));
  if (Done) return (Done === day ? "done today" : "done on " + on(Done)) + (Yearly ? " · due again on " + on(Due) : "");
  return (Due < day ? "was due on " + on(Due) : Due === day ? "due today" : "by " + on(Due, Due <= laterDay(day, soon))) + (Yearly ? " · every year" : "");
}

/** @param {Task} task @param {string} day */
function line(task, day) {
  const { ID, Task, Due, Done } = task, id = esc(ID), look = Done ? "done" : Due < day ? "late" : Due <= laterDay(day, soon) ? "near" : shownFrom(Due) > day ? "later" : "";
  const said = "<span>" + own(Task) + "</span><small>" + esc(when(task, day)) + "</small>";
  return '<li class="' + look + '"><button type="button" class="task-tick" role="checkbox" aria-checked="' + !!Done + '" aria-label="' + esc("Done: " + verbatim(Task)) + '" data-tick="' + id + '">' + icon("Check") + "</button>" +
    (Done ? '<div class="task-text">' + said + "</div>" : '<button type="button" class="task-text" data-own-task="' + id + '" aria-haspopup="dialog">' + said + "</button>" +
      '<button type="button" class="task-calendar" data-calendar="' + id + '" title="Put into the calendar" aria-label="' + esc("Put into the calendar: " + verbatim(Task)) + '">' + icon("CalendarPlus") + "</button>") + "</li>";
}

/**
 * The lines, and how many of them wait. Those due later and those done before today are folded.
 * @param {Task[]} tasks @param {string} day today @param {boolean} [unfolded]
 */
export function ownTasks(tasks, day, unfolded = false) {
  const here = tasks.filter(({ Due, Done }) => (Done ? Done === day : shownFrom(Due) <= day)), rest = tasks.filter((task) => !here.includes(task));
  const later = rest.filter(({ Done }) => !Done).length, done = rest.length - later;
  const list = (/** @type {Task[]} */ some) => (some.length ? '<ul class="own-tasks">' + some.map((task) => line(task, day)).join("") + "</ul>" : "");
  return {
    open: here.filter(({ Done }) => !Done).length,
    lines: list(here) + (rest.length ? "<details" + (unfolded ? " open" : "") + "><summary>" +
      [later && (later === 1 ? "1 later" : later + " later"), done && (done === 1 ? "1 done" : done + " done")].filter(Boolean).join(" · ") + "</summary>" + list(rest) + "</details>" : "") +
      '<div class="task-keys"><button type="button" class="secondary" data-own-task="new" aria-label="Add a task" aria-haspopup="dialog">' + icon("Plus") + "Task</button>" +
      '<button type="button" class="secondary" data-calendar="all"' + (waiting(tasks).length ? "" : " hidden") + ">Into the calendar</button></div>",
  };
}
// A yearly one that was ticked off waits for the next year.
const waiting = (/** @type {Task[]} */ tasks) => tasks.filter(({ Yearly, Done }) => Yearly || !Done);

/** Says something below the list. @param {HTMLElement} article @param {string} text */
export function tellTasks(article, text) {
  const place = article.querySelector("#task-said");
  if (place) place.textContent = text;
}

/**
 * What the keys in the list do. Gives what waits until every tap before has come to its end, or only where one on the task
 * named is under way, and then says why one came to nothing. @param {Page} page
 */
export function watchTasks(page) {
  const { article } = page, of = (/** @type {string | undefined} */ id) => page.tasks()?.find(({ ID }) => ID === id);
  // What each circle was tapped to last, until the list says so as well, and the task as it was then.
  const wanted = /** @type {Map<string, { done: boolean, was: Task, change: (body: object) => Promise<Task[]> }>} */ (new Map());
  let settled = Promise.resolve("");
  // The line stays where it is, so that the next tap meets the one it is meant for. So does the focus: on the key it is on,
  // or on the circle where that key goes, as those of a task that is done do.
  const paint = (/** @type {string} */ id) => {
    const tick = /** @type {HTMLElement | null} */ (article.querySelector('[data-tick="' + CSS.escape(id) + '"]')), host = tick?.parentElement, task = of(id);
    if (!host || !task) return;
    const keys = () => [...host.querySelectorAll("button")], focused = keys().findIndex((key) => key === document.activeElement);
    const made = document.createElement("template");
    made.innerHTML = line(task, page.day());
    const now = /** @type {HTMLElement} */ (made.content.firstElementChild);
    host.className = now.className;
    tick.setAttribute("aria-checked", String(!!task.Done));
    while (tick.nextSibling) tick.nextSibling.remove();
    host.append(...[...now.children].slice(1));
    if (focused > 0) (keys()[focused] || tick).focus();
    const all = /** @type {HTMLElement | null} */ (article.querySelector('[data-calendar="all"]'));
    if (all) all.hidden = !waiting(page.tasks() || []).length;
    page.count();
  };
  // One step after the other, each with the task as the one before left it, also where another workspace was opened since.
  const settle = async () => {
    let said = "", list = /** @type {Task[]} */ ([]);
    for (let [next] = wanted; next; [next] = wanted) {
      const [id, tap] = next, task = (page.tasks() || list).find(({ ID }) => ID === id) || tap.was;
      try {
        if (!!task.Done !== tap.done) list = await tap.change({ ID: id, Revision: task.Revision, Step: tap.done ? "done" : "open" });
      } catch (/** @type {any} */ error) {
        // What was tapped since then was meant for the task as it stood there, so it counts no more either. After another
        // sign-in it was tapped in the list as it is now.
        if (!error.signedOut) {
          wanted.delete(id);
          said = error.message || "Operation failed.";
        }
      }
      // Tapped again meanwhile, it goes on from what the list says now.
      if (wanted.get(id) === tap) wanted.delete(id);
      if (!wanted.has(id)) paint(id);
    }
    if (said) page.failed(said);
    return said;
  };
  const tick = (/** @type {HTMLElement} */ b) => {
    const id = b.dataset.tick || "", was = of(id), done = b.getAttribute("aria-checked") !== "true", idle = !wanted.size;
    if (!was) return;
    b.setAttribute("aria-checked", String(done));
    page.count();
    tellTasks(article, "");
    wanted.set(id, { done, was, change: page.changes() });
    if (idle) settled = settle();
  };
  article.addEventListener("click", ({ target }) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest?.("#own-tasks :is([data-tick], [data-own-task], [data-calendar])"));
    if (!b) return;
    const { tick: circle, ownTask, calendar } = b.dataset, id = circle || ownTask || calendar || "", task = of(id);
    // Somebody else deleted it, or ticked off what its line still offers to change: the answer to a tap on another one told.
    if (!["new", "all"].includes(id) && (!task || (!circle && task.Done && !wanted.has(id)))) page.failed("This was changed in the meantime. Look at it again.");
    else if (circle) tick(b);
    else if (ownTask) page.edit(b, task);
    else page.calendar(task ? [task] : waiting(page.tasks() || []));
  });
  return (/** @type {string} */ id = "") => (!id || wanted.has(id) ? settled : Promise.resolve(""));
}
