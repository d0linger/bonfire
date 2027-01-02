// What the cashiers note to be done by a day: which lines show and what they say, and the file for the calendar. Every task
// here is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { addWordings, createTranslator, sourceText } from "../web/i18n.js";
import { ownTasks } from "../web/own-tasks.js";
import { calendarFile } from "../web/task-entry.js";
import { toDo } from "../web/workplace.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

const day = "2043-06-15", words = await wordings(), german = createTranslator(words);
addWordings(words);
const shown = (lang) => { globalThis.document = lang ? { documentElement: { lang } } : undefined; };
test.beforeEach(() => shown("en"));
test.afterEach(() => shown(""));
let n = 0;
const task = (Task, Due, more = {}) => ({ ID: "00000000-0000-4000-8000-" + String(++n).padStart(12, "0"), Task, Due, Yearly: false, Done: "", Revision: 1, ...more });
// What can be read: not a key that is hidden.
const texts = (html) => [...html.split(/<button[^<>]* hidden>[^<]*<\/button>/).join("").matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => sourceText({ nodeType: 3, data: part }).trim()).filter(Boolean);
const said = (...tasks) => texts(ownTasks(tasks, day).lines);

test("a task shows from thirty days before it is due, and each line says by when", () => {
  const keys = ["Task", "Into the calendar"];
  for (const [due, words, look, more] of [
    ["2043-06-14", "was due on 14 June", "late"], ["2042-12-31", "was due on 31 December 2042", "late"], [day, "due today", "near"],
    ["2043-06-16", "by Tuesday 16 June", "near"], ["2043-06-22", "by Monday 22 June", "near"], ["2043-06-23", "by 23 June", ""],
    ["2043-07-15", "by 15 July · every year", "", { Yearly: true }],
  ]) {
    const { lines, open } = ownTasks([task("Synthetic duty", due, more)], day);
    assert.deepEqual([texts(lines), open, lines.match(/<li class="([^"]*)"/)[1]], [["Synthetic duty", words, ...keys], 1, look], due);
  }
  const { lines, open } = ownTasks([task("Synthetic duty", "2043-07-16"), task("Synthetic audit", "2044-02-29", { Yearly: true })], day);
  assert.deepEqual([texts(lines), open], [["2 later", "Synthetic duty", "by 16 July", "Synthetic audit", "by 29 February 2044 · every year", ...keys], 0]);
  assert.equal(lines.includes("<details><summary>"), true);
  assert.equal(ownTasks([task("Synthetic duty", "2043-07-16")], day, true).lines.includes("<details open>"), true);
});

test("one ticked off keeps its line for the day, and is folded away afterwards", () => {
  const done = task("Synthetic letter", "2043-06-20", { Done: day }), yearly = task("Synthetic audit", "2044-06-18", { Done: day, Yearly: true });
  const before = task("Synthetic form", "2043-06-01", { Done: "2043-06-14" }), open = task("Synthetic call", "2043-06-21"), now = ownTasks([done, yearly, open, before], day);
  assert.deepEqual([texts(now.lines), now.open], [[
    "Synthetic letter", "done today", "Synthetic audit", "done today · due again on 18 June 2044", "Synthetic call", "by Sunday 21 June",
    "1 done", "Synthetic form", "done on 14 June", "Task", "Into the calendar"], 1]);
  // It is ticked, cannot be changed, and does not go into the calendar any more.
  const [first] = now.lines.split("</li>");
  assert.deepEqual([first.includes('aria-checked="true"'), first.includes("data-own-task"), first.includes("data-calendar")], [true, false, false]);
  assert.deepEqual(said(before, task("Synthetic later", "2043-09-01")).slice(0, 1), ["1 later · 1 done"]);
  // With nothing left to remind of there is no key for it.
  assert.deepEqual(said(done), ["Synthetic letter", "done today", "Task"]);
  assert.deepEqual(said(), ["Task"]);
});

test("what a task is called is data, in the line and in the names of its keys", () => {
  const { lines } = ownTasks([task('<b>Pay</b> "Every year"', day)], day);
  assert.equal(lines.includes("<b>"), false);
  assert.equal(texts(lines)[0], '&lt;b&gt;Pay&lt;/b&gt; &quot;Every year&quot;');
  assert.match(lines, /aria-label="Done: [^"]*&lt;b&gt;Pay/);
});

test("the list on the overview counts both, and is there with nothing to do", () => {
  const list = (work, tasks) => texts(toDo(work, false, "Admin", true, "", tasks && ownTasks(tasks, day)));
  assert.deepEqual(list(['<a class="task">Bills</a>'], [task("Synthetic duty", day)]), ["To do", "2 open", "Bills", "Synthetic duty", "due today", "Task", "Into the calendar"]);
  assert.deepEqual(list([], []), ["To do", "nothing open", "Task"]);
  assert.match(toDo([], false, "Admin", true, "", null), /^<section id="to-do" hidden>/);
  assert.equal(toDo([], false, "Admin", true), "");
});

test("every wording has its German", () => {
  shown("de");
  const all = said(task("Ansuchen", "2043-06-19"), task("Prüfung", "2043-07-01", { Yearly: true }), task("Meldung", "2043-06-01"), task("Brief", day), task("Fest", "2044-06-20", { Done: day, Yearly: true }), task("Spät", "2044-01-05"), task("Alt", day, { Done: "2043-06-02" }));
  assert.deepEqual(all.map(german), [
    "Ansuchen", "bis Freitag, 19. Juni", "Prüfung", "bis 1. Juli · jedes Jahr", "Meldung", "war am 1. Juni fällig", "Brief", "heute fällig", "Fest", "heute erledigt · wieder fällig am 20. Juni 2044",
    "1 später · 1 erledigt", "Spät", "bis 5. Jänner 2044", "Alt", "erledigt am 2. Juni", "Aufgabe", "In den Kalender"]);
});

const file = (...tasks) => calendarFile(tasks, new Date("2043-06-15T05:04:03.021Z"));
const unfolded = (text) => text.replaceAll("\r\n ", "").split("\r\n");

test("the calendar takes over whole days, with a reminder a week and a day before", () => {
  const one = task("Synthetic letter", "2043-06-20", { Revision: 4 });
  assert.deepEqual(unfolded(file(one)), [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BONFIRE//To do//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", "UID:" + one.ID + "@bonfire", "DTSTAMP:20430615T050403Z", "SEQUENCE:4", "DTSTART;VALUE=DATE:20430620", "DTEND;VALUE=DATE:20430621",
    "SUMMARY:Synthetic letter", "DESCRIPTION:From BONFIRE. Tick it off there once it is done.", "TRANSP:TRANSPARENT",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Synthetic letter", "TRIGGER:-P6DT15H", "END:VALARM",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Synthetic letter", "TRIGGER:-PT15H", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", ""]);
  shown("de");
  assert.ok(file(one).includes("DESCRIPTION:Aus BONFIRE. Haken Sie es dort ab\\, sobald es erledigt ist."));
});

test("a yearly task returns each year, also one of 29 February", () => {
  const rules = (due) => unfolded(file(task("Synthetic audit", due, { Yearly: true }))).filter((line) => /^(RRULE|DT(START|END))/.test(line));
  assert.deepEqual(rules("2043-12-31"), ["DTSTART;VALUE=DATE:20431231", "DTEND;VALUE=DATE:20440101", "RRULE:FREQ=YEARLY"]);
  assert.deepEqual(rules("2044-02-29"), ["DTSTART;VALUE=DATE:20440229", "DTEND;VALUE=DATE:20440301", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1"]);
  assert.equal(file(task("Synthetic letter", day)).includes("RRULE"), false);
});

test("no text of a task ends its line early or makes one of its own", () => {
  const text = "Ansuchen, Löschgruppe; C:\\Plan\r\nEND:VEVENT\u0007 für den Spreizer 🚒 " + "äöü".repeat(40), all = file(task(text, day), task("b", day));
  for (const line of all.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.equal(/[^\r]\n|\r[^\n]/.test(all), false);
  const lines = unfolded(all);
  assert.equal(lines.find((line) => line.startsWith("SUMMARY:")), "SUMMARY:Ansuchen\\, Löschgruppe\\; C:\\\\Plan END:VEVENT  für den Spreizer 🚒 " + "äöü".repeat(40));
  assert.deepEqual([lines.filter((line) => line === "END:VEVENT").length, lines.filter((line) => line.startsWith("BEGIN:VALARM")).length], [2, 4]);
});
