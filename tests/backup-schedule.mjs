// When backups are made and what of them is kept, on the page Backup, on a
// computer and a phone: after new bookings, on days of the week at a time, by an
// expression for the rest, or by hand, in steps or for some days. Only what belongs to a choice is shown and sent. The real
// worker then follows what is entered, and the page says up to when everything
// is saved.
import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import { clockTime, today } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const status = () => call("admin/backup?files=none");
// A schedule after bookings has no times of its own; the worker keeps its weekly run as such.
const plan = (target, { cron, days, bookings, steps }) => call("admin/backup", { action: "schedule", target, cron: bookings ? "" : cron, days, bookings, steps });
// The worker looks every half minute at what was entered.
const until = async (done, missing) => {
  for (let i = 0; i < 240; i++) {
    const state = await status();
    if (done(state)) return state;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw Error(missing);
};
const clock = (time) => clockTime(time).slice(-5);
// Such as "Next run: Monday, 11 January 2027, at 02:30".
const nextRun = (time) => {
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Vienna" }).formatToParts(new Date(time));
  const [weekday, ...day] = ["weekday", "day", "month", "year"].map((type) => parts.find((part) => part.type === type).value);
  return "Next run: " + weekday + ", " + day.join(" ") + ", at " + clock(time);
};
const before = (await status()).schedules;

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const open = async (phone, colorScheme) => {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone, colorScheme });
  assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Backup");
  const tab = (name) => page.locator(".bk .tabs").getByRole("button", { name, exact: true }).click();
  await tab("Schedules and destinations");
  const form = (target) => page.locator('[data-bk-form="schedule"]').filter({ has: page.locator('[name=target][value="' + target + '"]') });
  // Until the page has read the status again and shows it.
  const read = async (click) => {
    const answered = page.waitForResponse((response) => response.url().includes("/api/admin/backup?files=all"));
    await click.click();
    await (await answered).finished();
    await page.waitForTimeout(200);
  };
  return {
    context, page, tab, form,
    card: () => page.locator(".bk-stats > div").first().innerText(),
    refresh: () => read(page.getByRole("button", { name: "Refresh", exact: true })),
    save: async (target) => {
      await read(form(target).getByRole("button", { name: "Save schedule", exact: true }));
      assert.ok(await page.getByText("Schedule saved.", { exact: true }).isVisible());
      return (await status()).schedules[target];
    },
  };
};
const stored = ({ since, ...schedule }) => (assert.ok(Date.parse(since) > 0), schedule);

try {
  await plan("local", { cron: "", days: 30 });
  await plan("probe", { cron: "", days: 30 });
  for (const [phone, colorScheme] of [[false, "light"], [true, "light"], [true, "dark"]]) {
    const { context, page, form } = await open(phone, colorScheme);
    const local = form("local"), where = (phone ? "phone " : "computer ") + colorScheme;
    const shown = (f) => f.locator("[data-part]").evaluateAll((parts) => parts.filter((part) => !part.hidden).map((part) => part.dataset.part));
    // As it is set: by hand, for 30 days.
    assert.deepEqual([await local.locator("[name=when]").inputValue(), await local.locator("[name=keep]").inputValue(), await shown(local)], ["hand", "days", ["keep:days"]], where);
    const fields = { times: [...Array(7).fill("day"), "time"], formula: ["cron"] };
    for (const [when, keep, parts] of [["bookings", "steps", ["when:bookings", "keep:steps"]], ["times", "days", ["when:times", "keep:days"]], ["formula", "days", ["when:formula", "keep:days"]], ["hand", "steps", ["keep:steps"]]]) {
      await local.locator("[name=when]").selectOption(when);
      await local.locator("[name=keep]").selectOption(keep);
      assert.deepEqual(await shown(local), parts, where);
      // A field that is not shown is not sent either.
      assert.deepEqual(await local.evaluate((f) => [...new FormData(f).keys()]), ["target", "when", ...(fields[when] || []), "keep", ...(keep === "days" ? ["days"] : [])], where);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen: " + where);
      const report = await new AxeBuilder({ page }).include(".bk").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where + " " + when);
    }
    // A restore test follows fixed times only, and has nothing to keep.
    assert.deepEqual(await form("probe").locator("option").allInnerTexts(), ["At fixed times", "By a cron expression", "By hand only"]);
    // A day is as large as a finger, and one tap on it is enough.
    await local.locator("[name=when]").selectOption("times");
    const monday = local.getByRole("checkbox", { name: "Monday", exact: true }), box = await monday.boundingBox();
    assert.ok(box.width >= 38 && box.height >= 38, where + ": a day of " + box.width + " by " + box.height);
    await (phone ? monday.tap() : monday.click());
    assert.equal(await monday.isChecked(), false);
    assert.equal(await form("probe").locator("[name=keep], [name=days]").count(), 0);
    await context.close();
  }

  const { context, page, tab, form, card, refresh, save } = await open(false, "light");
  const local = form("local"), when = local.locator("[name=when]"), keep = local.locator("[name=keep]");
  // Fixed times are every night at first. Without a day nothing is saved.
  await when.selectOption("times");
  const days = local.getByRole("checkbox"), time = local.getByLabel("Time", { exact: true }), gap = local.getByText("When the clocks go forward in March", { exact: false });
  assert.deepEqual([await days.count(), await local.locator("[name=day]:checked").count(), await time.inputValue(), await gap.isVisible()], [7, 7, "03:00", false]);
  for (const day of await days.all()) await day.uncheck();
  await local.getByRole("button", { name: "Save schedule", exact: true }).click();
  assert.equal(await days.first().evaluate((field) => field.validationMessage), "Choose at least one day.");
  assert.equal((await status()).schedules.local.cron, "");
  for (const day of ["Thursday", "Monday"]) await local.getByRole("checkbox", { name: day, exact: true }).check();
  // An hour that one night of the year does not have.
  await time.fill("02:30");
  assert.ok(await gap.isVisible());
  await local.locator("[name=days]").fill("14");
  assert.deepEqual(stored(await save("local")), { cron: "30 2 * * 1,4", days: 14 });
  assert.deepEqual([await when.inputValue(), await local.locator("[name=day]:checked").evaluateAll((all) => all.map((day) => day.value)), await time.inputValue()], ["times", ["1", "4"], "02:30"]);
  // The next run is named by its day, and the card tells the schedule in words.
  const planned = await until((state) => state.local.next, "No run is planned.");
  await refresh();
  const next = local.locator("xpath=following-sibling::p[1]");
  assert.match(nextRun(planned.local.next), /^Next run: (Monday|Thursday), .* at 02:30$/);
  assert.equal(await next.innerText(), nextRun(planned.local.next));
  await tab("Backups");
  assert.match(await page.locator("section").filter({ has: page.getByRole("heading", { name: "Local volume", exact: true }) }).innerText(), /Schedule\s+Mo, Th at 02:30\s/);
  await tab("Schedules and destinations");
  // What days and a time cannot say is an expression, and stays one.
  const probe = form("probe");
  await probe.locator("[name=when]").selectOption("formula");
  await probe.getByRole("button", { name: "Save schedule", exact: true }).click();
  assert.equal(await probe.locator("[name=cron]").evaluate((field) => field.validity.valueMissing), true);
  await probe.locator("[name=cron]").fill("0 4 1 * *");
  assert.equal((await save("probe")).cron, "0 4 1 * *");
  assert.deepEqual([await probe.locator("[name=when]").inputValue(), await probe.locator("[name=cron]").inputValue()], ["formula", "0 4 1 * *"]);
  await probe.locator("[name=when]").selectOption("hand");
  assert.equal((await save("probe")).cron, "");

  // After new bookings, and once a week without any.
  await when.selectOption("bookings");
  await keep.selectOption("steps");
  assert.deepEqual(stored(await save("local")), { cron: "0 3 * * 0", days: 0, bookings: true, steps: true });
  assert.deepEqual([await when.inputValue(), await keep.inputValue()], ["bookings", "steps"]);
  await tab("Backups");
  const volume = page.locator("section").filter({ has: page.getByRole("heading", { name: "Local volume", exact: true }) });
  assert.match(await volume.innerText(), /Schedule\s+15 minutes after the last booking,\s+after 2 hours at the latest\s+Without new bookings\s+Once a week\s+Retention\s+Daily for 14 days\s+Monthly for 13 months\s+Yearly for 8 years\s+Free space\s+[\d.]+(,\d)? [MG]B/);
  // The audit log names what was changed.
  const [change] = (await call("admin/audit?q=backup_schedule")).rows.filter((row) => row.Changes?.after_bookings);
  assert.deepEqual([change?.Changes.after_bookings.new_value, change?.Changes.kept_in_steps.new_value, change?.Changes.retention_days.new_value], [true, true, 0]);

  // A backup holds everything up to its start.
  const asked = Date.now();
  await call("admin/backup", { action: "backup", target: "local" }, 202);
  const done = await until((state) => !state.active && Date.parse(state.local.saved?.at) >= asked - 1000, "The backup did not end.");
  assert.equal(done.local.outcome, "ok", JSON.stringify(done.local));
  await refresh();
  const saved = done.local.saved.at, day = today(new Date(saved)) === today() ? "today, " + clock(saved) : clockTime(saved);
  assert.equal(await card(), "Everything is saved up to\n" + day + "\nNothing new since then");
  await tab("Schedules and destinations");
  await page.getByText("Next run: 15 minutes after the next booking, otherwise " + clockTime(done.local.next), { exact: true }).waitFor();

  // What is entered then waits a quarter of an hour for the next one.
  const [y] = await unusedYears(call, 3400, 3480);
  await call("years", { Name: "Backup schedule " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
  const waiting = await until((state) => state.local.new, "The worker did not notice the entry.");
  assert.equal(Date.parse(waiting.local.next) - Date.parse(waiting.local.new.last), 15 * 60000);
  await refresh();
  assert.equal(await card(), "Everything is saved up to\n" + day + "\nNewer entries will be saved at " + clock(waiting.local.next));
  assert.equal(await local.locator("xpath=following-sibling::p[1]").innerText(), nextRun(waiting.local.next));

  // Of another day, the date is named; a failure is said first.
  const answer = async (route) => {
    const response = await route.fetch(), state = await response.json();
    await route.fulfill({ response, json: { ...state, local: { ...state.local, outcome: "failed", saved: { at: "2031-05-20T19:40:00Z" } } } });
  };
  await page.route("**/api/admin/backup?files=all", answer);
  await refresh();
  assert.equal(await card(), "Everything is saved up to\n20/05/2031, 21:40\nFailed");
  await page.unroute("**/api/admin/backup?files=all", answer);
  await context.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await plan("local", before.local);
  await plan("probe", before.probe);
}
console.log("PASS backup schedule after bookings or at fixed times, archives in steps or for days, on a computer and a phone");
