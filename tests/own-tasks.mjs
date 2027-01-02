// What the cashiers note to be done by a day, on the overview of the year that runs: the lines, ticking them off one after
// the other, the form and the file for the calendar, on a computer and on a phone. The list is the installation's own, so
// what was there before stays, and each run takes off what it noted. Every task here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { bookState } from "../web/workplace.js";
import { chromium } from "./english-browser.mjs";
import { admin, auditFixture, basic, createUser, onlineClient } from "./local-api.mjs";
import { testPassword } from "./test-password.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 6), plain = (text) => text.replace(/\s+/g, " ").trim();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const on = (days) => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10), slashed = (day) => day.split("-").reverse().join("/");
// So many days ahead lies one that every year has, for the yearly one.
const ahead = on(100).endsWith("-02-29") ? 101 : 100;
// "Friday 15 January", and with the year where it is another one.
const spoken = (day, weekday) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", ...(weekday && { weekday: "long" }), ...(day.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) }).format(new Date(day));
const begun = (await call("years")).filter(({ Starts }) => Starts <= today).sort((a, b) => b.Starts.localeCompare(a.Starts))[0];
// The year that runs, or one of its own where none has begun.
const year = begun || (await call("years", { Name: "Running " + tag, Starts: today.slice(0, 4) + "-01-01", Ends: today.slice(0, 4) + "-12-31" }));
const spaces = await call("events?year=" + year.ID), ledger = spaces.find((e) => e.General), elsewhere = await auditFixture("2864-03-01");
const keep = async (body) => (await call("events/tasks", { Event: ledger.ID, ...body })).tasks.Tasks, listed = async () => (await call("online?event=" + ledger.ID, {})).tasks.Tasks;
// Without an opening balance the overview shows the first steps, and no count.
const { entries } = await call("online?event=" + ledger.ID, {});
if (bookState(ledger, entries, entries, null).reconciliation.book_balance_cents == null)
  await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "opening", Target: randomUUID(), Base: 0, Data: { Date: ledger.Starts, Label: "Opening balance", Amount: 100000 } }] });
// What an interrupted run of this test left: its names end with the run's own mark.
for (const { ID, Task, Revision } of await listed()) if (/^Synthetic [a-z]+ [0-9a-f]{6}$/.test(Task)) await keep({ ID, Revision, Step: "gone" });
const mine = async () => (await listed()).filter(({ Task }) => Task.endsWith(tag)), before = await listed();
const letter = "Synthetic letter " + tag, audit = "Synthetic audit " + tag, form = "Synthetic form " + tag;

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(size, authorization = admin) {
  const context = await browser.newContext(size);
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), card = page.locator("#to-do");
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The report on donations, due until the end of February, would join the list a moment later and count as well.
  await page.route("**/api/donation-reports/due", (route) => route.fulfill({ json: null }));
  const line = (name) => card.locator(".own-tasks li").filter({ hasText: name }), settled = () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  return {
    context, page, dialog, card, line, settled, editor: dialog.locator("#own-task"), said: card.locator("#task-said"),
    tick: (name) => line(name).getByRole("checkbox", { name: "Done: " + name }),
    text: async (name) => plain(await line(name).locator(".task-text").innerText()),
    // How many are open as the heading says, and how many lines are.
    async open() {
      const shown = await card.locator(".panel-head .muted").innerText(), lines = await card.locator('.task, #own-tasks > ul [aria-checked="false"]').count();
      assert.equal(shown, lines ? lines + " open" : "nothing open");
      return lines;
    },
    async visit(name = "Übersicht", space = ledger) {
      await page.goto("about:blank");
      await page.goto(base + "/#" + encodeURIComponent(name) + "/" + year.ID + "/" + space.ID);
      await settled();
    },
    async note(name, day, yearly = false) {
      await card.getByRole("button", { name: "Add a task" }).click();
      await dialog.locator("[name=Task]").fill(name);
      await dialog.locator("[name=Due]").fill(day);
      if (yearly) await dialog.locator("[name=Yearly]").check();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
    },
    async accessible(what, part) {
      const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
    // A tap between two keys of the list meets neither.
    async apart() {
      assert.deepEqual(await card.evaluate((list) => {
        const keys = [...list.querySelectorAll("button, summary, a[href]")].filter((key) => key.checkVisibility()).map((key) => [key.ariaLabel || key.textContent.trim(), key.getBoundingClientRect()]);
        const gap = (a, b) => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        return keys.flatMap(([name, place], i) => keys.slice(i + 1).filter(([, other]) => gap(place, other) < 3.5).map(([other]) => name + " | " + other));
      }), []);
    },
    async saved(press) {
      const [file] = await Promise.all([page.waitForEvent("download"), press.click()]);
      return [file.suggestedFilename(), (await readFile(await file.path(), "utf8")).replaceAll("\r\n ", "")];
    },
  };
}
// Holds one request back until it is released.
function held() {
  let release;
  const waits = new Promise((done) => (release = done));
  return { release, route: async (route) => (await waits, route.continue()) };
}
// Holds one answer back, or loses it then: the server has done its part once it is there.
async function heldAnswer(page, url, lost = false) {
  const answer = {}, there = new Promise((done) => (answer.came = done)), released = new Promise((done) => (answer.release = done));
  await page.route(url, async (route) => {
    const response = await route.fetch();
    answer.came();
    await released;
    await (lost ? route.abort() : route.fulfill({ response }));
  }, { times: 1 });
  return { there, release: answer.release };
}

async function desk() {
  const at = await open({ viewport: { width: 1280, height: 900 } }), { page, dialog, card, editor, said } = at, steps = [], changes = "**/api/events/tasks";
  page.on("request", (request) => request.url().endsWith("/api/events/tasks") && steps.push(request.postDataJSON().Step || "saved"));
  await at.visit();
  const was = await at.open();
  await card.getByRole("button", { name: "Add a task" }).click();
  await editor.waitFor();
  assert.deepEqual([await dialog.locator("h2").innerText(), await page.evaluate(() => document.activeElement.name), await editor.getByRole("button", { name: "Delete" }).count()], ["New task", "Task", 0]);
  await at.accessible("the form", "#entry-dialog");
  // Every year needs a day that each year has.
  await editor.locator("[name=Task]").fill(letter);
  await editor.locator("[name=Due]").fill("2044-02-29");
  await editor.locator("[name=Yearly]").check();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.locator(".entry-error").filter({ hasText: "Most years have no 29 February. Choose the day before or after." }).waitFor();
  await page.keyboard.press("Escape");
  await at.note(letter, on(3));
  // It stands in the list at once, and the key it was noted with has the focus again.
  assert.deepEqual([await at.text(letter), await said.innerText(), await at.open(), await page.evaluate(() => document.activeElement.getAttribute("aria-label"))], [letter + " by " + spoken(on(3), true), "Saved.", was + 1, "Add a task"]);
  await at.note(form, on(-2));
  assert.deepEqual([await at.text(form), await at.open()], [form + " was due on " + spoken(on(-2)), was + 2]);
  // What is due later is folded, and the page says from when it shows.
  await at.note(audit, on(ahead), true);
  const more = card.locator("#own-tasks > details");
  assert.deepEqual([await said.innerText(), await at.open(), await at.line(audit).isVisible()], ["Saved. It shows here from " + slashed(on(ahead - 30)) + ".", was + 2, false]);
  await more.locator("summary").click();
  assert.equal(await at.text(audit), audit + " by " + spoken(on(ahead)) + " · every year");
  await at.accessible("the list", "#to-do");
  await at.apart();

  // Two ticked off one right after the other, while the answer to the first is still on its way.
  const first = held(), places = async () => (await card.locator("#own-tasks > ul li .task-text > span").allInnerTexts()).filter((name) => name.endsWith(tag)), order = await places();
  await page.route(changes, first.route, { times: 1 });
  await at.tick(form).click();
  await at.tick(letter).click();
  assert.deepEqual([await at.tick(form).getAttribute("aria-checked"), await at.tick(letter).getAttribute("aria-checked"), await at.open()], ["true", "true", was]);
  first.release();
  await at.line(letter).getByText("done today").waitFor();
  assert.deepEqual((await mine()).filter(({ Done }) => Done === today).map(({ Task }) => Task), [form, letter]);
  // Each keeps its place, its circle the focus, and a second tap takes it up again.
  assert.deepEqual([await at.text(form), await places(), await page.evaluate(() => document.activeElement.getAttribute("aria-label"))], [form + " done today", order, "Done: " + letter]);
  await at.visit();
  assert.deepEqual([await places(), await at.open()], [order, was]);
  await at.tick(letter).click();
  await at.line(letter).getByText("by " + spoken(on(3), true)).waitFor();
  assert.equal(await at.open(), was + 1);
  // Whoever goes on with the Tab key before the answer is there keeps the focus in that line, whose other keys go with it.
  const slow = held(), focused = () => page.evaluate(() => { const { ownTask, tick } = document.activeElement.dataset; return ownTask ? "text" : tick && document.activeElement.getAttribute("aria-label"); });
  await page.route(changes, slow.route, { times: 1 });
  await at.tick(letter).click();
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "text");
  slow.release();
  await at.line(letter).getByText("done today").waitFor();
  assert.equal(await focused(), "Done: " + letter);
  await at.tick(letter).click();
  await at.line(letter).getByText("by " + spoken(on(3), true)).waitFor();
  // Three quick taps leave it as the last one meant it, whatever the answers to those before bring meanwhile.
  const gates = [held(), held()];
  let asked = 0;
  await page.route(changes, (route) => gates[asked++].route(route), { times: 2 });
  await at.tick(letter).click();
  await at.tick(letter).click();
  const second = page.waitForRequest((request) => request.url().endsWith("/api/events/tasks") && request.postDataJSON().Step === "open");
  gates[0].release();
  await second;
  assert.equal(await at.tick(letter).getAttribute("aria-checked"), "false");
  await at.tick(letter).click();
  gates[1].release();
  await at.line(letter).getByText("done today").waitFor();
  assert.equal((await mine()).find(({ Task }) => Task === letter).Done, today);
  await at.tick(letter).click();
  await at.line(letter).getByText("by " + spoken(on(3), true)).waitFor();
  // Where an answer got lost, the same step once more tells that it was made, and the tap after it goes on from there.
  steps.length = 0;
  const lost = await heldAnswer(page, changes, true);
  await at.tick(letter).click();
  await lost.there;
  await at.tick(letter).click();
  const opened = page.waitForResponse((response) => response.url().endsWith("/api/events/tasks") && response.request().postDataJSON().Step === "open");
  lost.release();
  await opened;
  assert.deepEqual([steps, await at.tick(letter).getAttribute("aria-checked"), (await mine()).find(({ Task }) => Task === letter).Done], [["done", "done", "open"], "false", ""]);
  // Another workspace opened meanwhile holds none of them back, whether it was ticked off or taken up again.
  const going = await heldAnswer(page, changes), { ID: last } = (await mine()).find(({ Task }) => Task === form);
  steps.length = 0;
  await at.tick(letter).click();
  await going.there;
  await at.tick(form).click();
  await at.tick(letter).click();
  await page.evaluate((hash) => (location.hash = hash), "#Übersicht/" + elsewhere.Year + "/" + elsewhere.ID);
  await card.locator("#own-tasks").waitFor({ state: "detached" });
  const ended = page.waitForResponse((response) => response.url().endsWith("/api/events/tasks") && response.request().postDataJSON().ID === last);
  going.release();
  await ended;
  assert.deepEqual([steps, (await mine()).map(({ Task, Done }) => [Task, Done]).sort()], [["done", "open", "open"], [[audit, ""], [form, ""], [letter, ""]]]);
  await at.visit();
  await at.tick(form).click();
  await at.line(form).getByText("done today").waitFor();
  // A yearly one is due again in a year.
  await more.locator("summary").click();
  await at.tick(audit).click();
  await at.line(audit).getByText("done today · due again on").waitFor();
  const { Due, Done } = (await mine()).find(({ Task }) => Task === audit);
  assert.deepEqual([Done, Due > on(460) && Due < on(470)], [today, true], Due);
  await at.tick(audit).click();
  await at.line(audit).getByText("by " + spoken(on(ahead))).waitFor();

  // Without any answer the circle is as it was before, and the page says why.
  await page.route(changes, (route) => route.abort(), { times: 2 });
  await at.tick(letter).click();
  await said.filter({ hasText: "The server could not be reached, or its answer was lost." }).waitFor();
  await at.settled();
  assert.match(await said.innerText(), /^The server could not be reached/);
  assert.deepEqual([await at.tick(letter).getAttribute("aria-checked"), await at.open()], ["false", was + 1]);
  // What somebody else changed meanwhile is shown as it is now, and no tap from before that goes out. The list read for it is
  // older than the answer to the next tap, and comes after it.
  const one = (await mine()).find(({ Task }) => Task === letter), stale = "This was changed in the meantime. Look at it again.";
  await keep({ ID: one.ID, Task: letter, Due: on(5), Yearly: false, Revision: one.Revision });
  steps.length = 0;
  const refused = held(), reading = await heldAnswer(page, "**/api/online?event=*");
  await page.route(changes, refused.route, { times: 1 });
  for (let taps = 0; taps < 3; taps++) await at.tick(letter).click();
  refused.release();
  await reading.there;
  assert.deepEqual([await said.innerText(), await at.tick(letter).getAttribute("aria-checked")], [stale, "false"]);
  await at.tick(form).click();
  await at.line(form).getByText("was due on").waitFor();
  reading.release();
  await at.settled();
  assert.deepEqual([steps, await at.text(letter), await at.tick(letter).getAttribute("aria-checked"), await at.text(form), await said.innerText()],
    [["done", "open"], letter + " by " + spoken(on(5), true), "false", form + " was due on " + spoken(on(-2)), stale]);

  // Somebody else changes a task while the answer to a tap and a reading are both on their way, or notes another, which is
  // not there yet, or deletes it. Whichever of the two knows of it, and whichever comes first, the list is shown with that.
  // The answer knows of it where the first one got lost: the same step once more is answered with the list as it is by then.
  const other = "Synthetic other " + tag;
  for (const [due, knows, first] of [[on(6), "reading", "reading"], [on(4), "reading", "answer"], [on(6), "answer", "answer"], [on(5), "answer", "reading"],
    ["", "answer", "answer"], ["", "answer", "reading"], ["", "answer", "reading"], ["", "answer", "answer"]]) {
    const now = await mine(), { ID, Revision } = now.find(({ Task }) => Task === letter), noted = now.find(({ Task }) => Task === other), done = await at.tick(form).getAttribute("aria-checked") !== "true";
    const answer = await heldAnswer(page, changes, knows === "answer"), reading = await heldAnswer(page, "**/api/online?event=*");
    const change = () => keep(due ? { ID, Task: letter, Due: due, Yearly: false, Revision } : noted ? { ID: noted.ID, Revision: noted.Revision, Step: "gone" } : { ID: randomUUID(), Task: other, Due: today, Yearly: false, Revision: 0 });
    await at.tick(form).click();
    await answer.there;
    if (knows === "reading") await change();
    await page.locator('nav [data-page="Kontakte"]').click();
    await page.getByRole("button", { name: "Refresh entries" }).click();
    await reading.there;
    if (knows === "answer") await change();
    for (const next of first === "answer" ? [answer, reading] : [reading, answer]) {
      const arrived = page.waitForResponse(next === answer ? changes : "**/api/online?event=*");
      next.release();
      await (await arrived).finished();
      if (next === reading) await at.settled();
    }
    await page.locator('nav [data-page="Übersicht"]').click();
    await at.line(form).locator('[aria-checked="' + done + '"]').waitFor();
    await at.line(other).waitFor({ state: due || noted ? "detached" : "attached" });
    if (!due) continue;
    await at.line(letter).getByText("by " + spoken(due, true)).waitFor();
    await at.line(letter).locator("[data-own-task]").click();
    assert.equal(await editor.locator("[name=Due]").inputValue(), due);
    await page.keyboard.press("Escape");
  }

  // Where a tap just before is refused, the task does not open as it was: the list is read anew, and says so.
  const before = (await mine()).find(({ Task }) => Task === letter), none = held();
  await keep({ ID: before.ID, Task: letter, Due: on(3), Yearly: false, Revision: before.Revision });
  await page.route(changes, none.route, { times: 1 });
  await at.tick(letter).click();
  await at.line(letter).locator("[data-own-task]").click();
  await page.locator('article[aria-busy="true"]').waitFor();
  none.release();
  await at.line(letter).getByText("by " + spoken(on(3), true)).waitFor();
  await at.settled();
  assert.deepEqual([await dialog.isVisible(), await said.innerText()], [false, stale]);
  // Ticked off and taken up again just before, a task opens as that leaves it, and the change is taken. One that is done by
  // then does not open.
  for (const taps of [2, 1]) {
    const under = await heldAnswer(page, changes);
    for (let tap = 0; tap < taps; tap++) await at.tick(letter).click();
    await under.there;
    await at.line(letter).locator("[data-own-task]").click();
    await page.locator('article[aria-busy="true"]').waitFor();
    assert.equal(await dialog.isVisible(), false);
    under.release();
    await at.settled();
    assert.equal(await editor.count(), taps - 1);
    if (taps === 1) continue;
    await editor.locator("[name=Due]").fill(on(4));
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual([await at.text(letter), await said.innerText()], [letter + " by " + spoken(on(4), true), "Saved."]);
  }
  assert.equal(await at.text(letter), letter + " done today");
  // Ticked off on an earlier day it is folded. Taken up again there, it counts where it stands.
  await page.route("**/api/online?event=*", async (route) => {
    const response = await route.fetch(), out = await response.json();
    for (const task of out.tasks.Tasks) if (task.Task === letter) task.Done = on(-3);
    await route.fulfill({ response, json: out });
  });
  await at.visit();
  await page.unroute("**/api/online?event=*");
  const counted = await at.open();
  await more.locator("summary").click();
  assert.equal(await at.text(letter), letter + " done on " + spoken(on(-3)));
  await at.tick(letter).click();
  await at.line(letter).getByText("by " + spoken(on(4), true)).waitFor();
  assert.equal(await card.locator(".panel-head .muted").innerText(), counted + 1 + " open");
  await at.visit();
  assert.equal(await at.open(), counted + 1);

  // What somebody else deletes or ticks off stands there as before until an answer tells of it. A click on it then changes
  // nothing any more: the list is read anew, and says so.
  for (const gone of [true, false]) {
    if (gone) await keep({ ID: randomUUID(), Task: other, Due: today, Yearly: false, Revision: 0 });
    await at.visit();
    const name = gone ? other : letter, { ID, Revision } = (await mine()).find(({ Task }) => Task === name), ticked = await at.tick(form).getAttribute("aria-checked");
    await keep({ ID, Revision, Step: gone ? "gone" : "done" });
    await at.tick(form).click();
    await at.line(form).getByText(ticked === "true" ? "was due on" : "done today").waitFor();
    await at.line(name).locator("[data-own-task]").click();
    await at.line(name).locator("[data-own-task]").waitFor({ state: "detached" });
    await at.settled();
    assert.deepEqual([await said.innerText(), await dialog.isVisible(), await at.line(name).count()], [stale, false, gone ? 0 : 1]);
  }
  await at.tick(letter).click();
  await at.line(letter).getByText("by " + spoken(on(4), true)).waitFor();

  // The text opens the form, and the focus returns to the line. What was ticked off just before goes first: its answer would
  // bring the list as it was without what the form saves.
  steps.length = 0;
  const earlier = await heldAnswer(page, changes);
  await at.tick(form).click();
  await earlier.there;
  await at.line(letter).locator("[data-own-task]").click();
  assert.deepEqual([await dialog.locator("h2").innerText(), await editor.locator("[name=Task]").inputValue(), await editor.locator("[name=Due]").inputValue(), await editor.locator("[name=Yearly]").isChecked()], ["Change task", letter, on(4), false]);
  await editor.locator("[name=Due]").fill(today);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator('article[aria-busy="true"]').waitFor();
  assert.deepEqual(steps, ["done"]);
  earlier.release();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual([steps, await at.text(form), await at.text(letter), plain(await page.evaluate(() => document.activeElement.textContent))], [["done", "saved"], form + " done today", letter + " due today", letter + "due today"]);
  await at.line(letter).locator("[data-own-task]").click();
  assert.equal(await editor.locator("[name=Due]").inputValue(), today);
  await page.keyboard.press("Escape");

  // One goes into the calendar by itself, or all that wait do.
  const [name, single] = await at.saved(at.line(letter).getByRole("button", { name: "Put into the calendar: " + letter }));
  assert.deepEqual([name, single.split("BEGIN:VEVENT").length - 1, single.includes("SUMMARY:" + letter), single.includes("DTSTART;VALUE=DATE:" + today.replaceAll("-", ""))], ["Task.ics", 1, true, true]);
  assert.equal(await said.innerText(), "Open the saved file: your calendar takes the task over and reminds you.");
  const [all, both] = await at.saved(card.getByRole("button", { name: "Into the calendar", exact: true })), waiting = (await listed()).filter(({ Done, Yearly }) => !Done || Yearly);
  assert.deepEqual([all, both.match(/^SUMMARY:.*/gm).map((text) => text.trim()).filter((text) => text.endsWith(tag))], ["Tasks.ics", ["SUMMARY:" + letter, "SUMMARY:" + audit]]);
  assert.deepEqual([both.split("BEGIN:VEVENT").length - 1, both.split("RRULE:FREQ=YEARLY").length - 1], [waiting.length, waiting.filter(({ Yearly }) => Yearly).length]);

  // Deleting asks first.
  const question = page.locator(".confirm-step");
  await at.line(letter).locator("[data-own-task]").click();
  await editor.getByRole("button", { name: "Delete" }).click();
  assert.ok(plain(await question.innerText()).includes(letter));
  await question.getByRole("button", { name: "Cancel" }).click();
  await editor.getByRole("button", { name: "Delete" }).click();
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual([await at.line(letter).count(), await said.innerText(), await at.open()], [0, "Deleted.", was]);

  // The search leads to the form, also from an event of the year.
  const fair = spaces.find((e) => !e.General && !e.Closed);
  for (const [name, space] of [["Journal", ledger], ...(fair ? [["Zahlungen", fair]] : [])]) {
    await at.visit(name, space);
    await page.keyboard.press("Control+K");
    await dialog.locator("#global-search [name=query]").fill("aufgabe");
    await dialog.locator(".search-places .task").filter({ hasText: "Add a task" }).click();
    await editor.waitFor();
    assert.ok(decodeURIComponent(page.url()).endsWith("#Übersicht/" + year.ID + "/" + ledger.ID), page.url());
    await page.keyboard.press("Escape");
  }
  await at.context.close();
}

// On a phone the same list stands below the figures, with room for a finger on each key.
async function phone() {
  const at = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), { page, dialog, card } = at, long = "Synthetic " + "donaudampfschifffahrt".repeat(4) + " " + tag;
  await at.visit();
  await at.note(long, on(1));
  await at.accessible("the phone's list", "#to-do");
  for (const key of ["[data-tick]", "[data-calendar]"]) {
    const { width, height } = await at.line(long).locator(key).boundingBox();
    assert.ok(width >= 44 && height >= 44, key + " is " + width + " × " + height);
  }
  // With the last one ticked off nothing is left for the calendar. To this page it is the only one.
  const all = card.getByRole("button", { name: "Into the calendar", exact: true });
  await page.route("**/api/events/tasks", async (route) => {
    const answer = await route.fetch(), { tasks } = await answer.json();
    await route.fulfill({ response: answer, json: { tasks: { ...tasks, Tasks: tasks.Tasks.filter(({ Task }) => Task === long) } } });
  }, { times: 2 });
  assert.equal(await all.isVisible(), true);
  await at.tick(long).tap();
  await at.line(long).getByText("done today").waitFor();
  assert.equal(await all.isVisible(), false);
  await at.tick(long).tap();
  await at.line(long).getByText("by " + spoken(on(1), true)).waitFor();
  assert.equal(await all.isVisible(), true);
  await at.line(long).locator("[data-own-task]").tap();
  await at.editor.waitFor();
  await at.accessible("the phone's form", "#entry-dialog");
  await dialog.getByRole("button", { name: "Delete" }).tap();
  await page.locator(".confirm-step").getByRole("button", { name: "Delete", exact: true }).tap();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await card.locator("li").filter({ hasText: long }).count(), 0);
  await at.context.close();
}

// A sign-in that ends while the form is still on its way leaves nothing of the task on the page.
async function late() {
  const at = await open({ viewport: { width: 1280, height: 900 } }), { page } = at, script = held(), signIn = async () => {
    await page.locator("#login [name=user]").fill("leitung");
    await page.locator("#login [name=pass]").fill(testPassword());
    await page.locator("#login").getByRole("button", { name: "Sign in", exact: true }).click();
  };
  let ended = false;
  const over = async () => {
    await at.context.clearCookies();
    ended = true;
    await page.locator("#login").waitFor();
  };
  // The page asks every second how long its sign-in lasts, as it does shortly before the end.
  await page.route("**/api/session", (route) => (ended ? route.continue() : route.fulfill({ json: { seconds: 121, renewable: true } })));
  await page.route("**/task-entry.js*", script.route, { times: 1 });
  await keep({ ID: randomUUID(), Task: letter, Due: today, Yearly: false, Revision: 0 });
  await at.visit();
  await Promise.all([page.waitForRequest("**/task-entry.js*"), at.line(letter).locator("[data-own-task]").click()]);
  await over();
  // Keys still under way are held back for a moment then, which does not pass on this page any more, but not beyond the next
  // sign-in: Escape closes the report below.
  await page.evaluate(() => ((now) => (Date.now = () => now))(Date.now()));
  await Promise.all([page.waitForResponse("**/task-entry.js*"), script.release()]);
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  assert.deepEqual([await page.locator("dialog[open]").count(), await page.getByText(letter).count(), await page.locator("#login").isVisible()], [0, 0, true]);
  // A restore ends every sign-in and may bring an earlier list, which whoever signs in again sees.
  let beside = false;
  await page.route("**/api/online?event=*", async (route) => {
    const response = await route.fetch(), out = await response.json(), { Tasks } = out.tasks || { Tasks: [] };
    await route.fulfill({ response, json: { ...out, tasks: beside ? { Changes: 1e6, Tasks: [] } : { Changes: 1, Tasks: Tasks.map((task) => (task.Task === letter ? { ...task, Due: on(4) } : task)) } } });
  });
  await signIn();
  await at.line(letter).getByText("by " + spoken(on(4), true)).waitFor();
  // What is read for a report may be from before, and says nothing of the list shown.
  await page.locator('nav [data-page="Berichte"]').click();
  beside = true;
  await page.locator("[data-assembly-report]").click();
  await at.dialog.getByRole("button", { name: "Save as PDF" }).waitFor();
  beside = false;
  await page.keyboard.press("Escape");
  await page.locator('nav [data-page="Kontakte"]').click();
  await Promise.all([page.waitForResponse("**/api/online?event=*"), page.locator('[data-act="sync"]').click()]);
  await at.settled();
  await page.locator('nav [data-page="Übersicht"]').click();
  await at.line(letter).getByText("by " + spoken(on(4), true)).waitFor();
  await page.unroute("**/api/online?event=*");
  // Nor does one that waits for the answer to a tap. The tap itself was made, as the next sign-in shows.
  ended = false;
  await at.visit();
  const tap = await heldAnswer(page, "**/api/events/tasks");
  await at.tick(letter).click();
  await tap.there;
  await at.line(letter).locator("[data-own-task]").click();
  await page.locator('article[aria-busy="true"]').waitFor();
  await over();
  tap.release();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  assert.deepEqual([await page.locator("dialog[open]").count(), await page.getByText(letter).count(), await page.locator("#login").isVisible()], [0, 0, true]);
  await signIn();
  await at.line(letter).getByText("done today").waitFor();
  // What is tapped after it counts, although the answer to a tap from before comes only then, be it that this was made or,
  // as somebody else had changed the task, refused.
  for (const refused of [false, true]) {
    ended = false;
    await at.visit();
    const before = await heldAnswer(page, "**/api/events/tasks"), { ID, Revision } = (await mine()).find(({ Task }) => Task === letter);
    if (refused) {
      await keep({ ID, Revision, Step: "open" });
      await keep({ ID, Task: letter, Due: on(2), Yearly: false, Revision: Revision + 1 });
    }
    await at.tick(letter).click();
    await before.there;
    await over();
    await signIn();
    await at.line(letter).getByText(refused ? "by " + spoken(on(2), true) : "due today").waitFor();
    await at.tick(letter).click();
    before.release();
    await at.line(letter).getByText("done today").waitFor();
    assert.deepEqual([(await mine()).find(({ Task }) => Task === letter).Done, await at.said.innerText()], [today, ""]);
  }
  await at.context.close();
}

try {
  await desk();
  await phone();
  await late();
  // Who only reads is not told of it, and an event of the year has no such list.
  const login = "tasks-" + tag + "@example.invalid", password = randomUUID() + randomUUID();
  await createUser(admin, { Name: login, Password: password, Role: "Read", Event: ledger.ID });
  const reader = await open({ viewport: { width: 1280, height: 900 } }, basic(login, password));
  await reader.visit();
  assert.equal(await reader.page.locator("#own-tasks, [data-own-task]").count(), 0);
  await reader.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS what the cashiers note to be done by a day");
} finally {
  await browser.close();
  for (const { ID, Revision } of await mine()) await keep({ ID, Revision, Step: "gone" });
  assert.equal((await listed()).length, before.length);
}
