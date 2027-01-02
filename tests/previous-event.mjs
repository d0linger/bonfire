// An event copied from last year's shows last year's figure beside each line
// of its financial statement, and last year's result as that event's own
// statement page has it. The columns fit a phone; a Read account that may
// not open last year's event is not shown it. Every booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { switchLanguage } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// Two consecutive fiscal years of this run's own, kept without accounts (a new
// year takes over the account mode of the one before), so that the run passes
// again on the same stack.
const [E, L] = await unusedYears(call, 4000, 5000, 2);
const yearOf = async (starts, Name) => {
  const year = await call("years", { Name, Starts: starts, Ends: starts.slice(0, 4) + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
  return year;
};
const earlier = await yearOf(E + "-01-01", "Comparison year " + E), later = await yearOf(L + "-01-01", "Comparison year " + L);
const name = "Lantern fair " + tag;
const source = await call("events", { Year: earlier.ID, Name: name, Starts: E + "-06-20", Ends: E + "-06-20" });
const op = (Kind, Date, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date, Label: "Synthetic " + Kind, Method: "Überweisung", ...Data } });
await call("online?event=" + source.ID, {
  Ops: [op("income", E + "-06-20", { Amount: 10000 }), op("expense", E + "-06-20", { Amount: 3000 })],
});
// Copied into the next fiscal year, where it takes this year's bookings.
const copied = await call("manage", { Action: "copy", Target: name, Start: L + "-06-19", End: L + "-06-19", Year: later.ID, CopyKinds: ["wallet"] },
  200, { "X-Bonfire-Event": source.ID });
await call("online?event=" + copied, { Ops: [op("income", L + "-06-19", { Amount: 12000 })] });
const reader = "comparison-reader-" + tag, readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: copied });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
async function open(options, year, event, user = "leitung", password = testPassword()) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Perioden/" + year + "/" + event);
  await page.locator("#login [name=user]").fill(user);
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#event-statement").waitFor();
  return { context, page };
}
const line = (page, title) =>
  page.locator("#event-statement .statement-row").filter({ has: page.locator("span", { hasText: new RegExp("^" + title + "$") }) });
// The figures as read, with the hidden column name and any kind of space evened out.
const figures = async (row) => (await row.locator(".num").allInnerTexts()).map((t) => t.replace("Last year", "").replace(/\s+/g, " ").trim());
const audit = async (page, where) => {
  const report = await new AxeBuilder({ page }).include("#event-statement").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
};

try {
  // Last year's result as last year's own statement page shows it.
  const before = await open({ viewport: { width: 1360, height: 900 } }, earlier.ID, source.ID);
  const lastResult = (await figures(before.page.locator("#event-statement .statement-total")))[0];
  assert.equal(lastResult, "€ 70,00");
  // An event with no earlier year's event shows one column.
  assert.equal(await before.page.locator("#event-statement.statement-compare").count(), 0);
  await before.context.close();

  const desk = await open({ viewport: { width: 1360, height: 900 } }, later.ID, copied);
  await desk.page.locator("#event-statement.statement-compare").waitFor();
  assert.match(await desk.page.locator(".statement-prior").innerText(), new RegExp("Last year\\s+" + name + "\\s+" + earlier.Name));
  assert.deepEqual(await desk.page.locator(".statement-head").innerText().then((t) => t.split(/\s+/).filter(Boolean)), ["This", "year", "Last", "year"]);
  assert.deepEqual(await figures(line(desk.page, "Other income")), ["€ 120,00", "€ 100,00"]);
  assert.deepEqual(await figures(line(desk.page, "Direct expenses")), ["€ 0,00", "-€ 30,00"]);
  assert.deepEqual(await figures(desk.page.locator("#event-statement .statement-total")), ["€ 120,00", lastResult]);
  // A line's postings still open beneath it.
  await line(desk.page, "Other income").click();
  await desk.page.locator("#event-statement details[open] p", { hasText: "Synthetic income" }).waitFor();
  await audit(desk.page, "1360");
  await desk.context.close();

  // On a phone both columns fit beneath the line's name.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, later.ID, copied);
  await phone.page.locator("#event-statement.statement-compare").waitFor();
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The statement is wider than the phone.");
  for (const box of await line(phone.page, "Other income").locator(".num").evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON())))
    assert.ok(box.left >= 0 && box.right <= 390, "A figure leaves the screen: " + JSON.stringify(box));
  // Shown in German, whose words run longer, no line's name runs into a figure.
  await switchLanguage(phone.page);
  await phone.page.waitForFunction(() => document.documentElement.lang === "de");
  const crossed = await phone.page.locator("#event-statement :is(.statement-row, .statement-total)").evaluateAll((rows) =>
    rows.flatMap((row) => {
      const name = row.firstElementChild.getBoundingClientRect();
      return [...row.querySelectorAll(":scope > .num")]
        .map((n) => n.getBoundingClientRect())
        .filter((n) => n.left < name.right && name.left < n.right && n.top < name.bottom && name.top < n.bottom)
        .map(() => row.firstElementChild.textContent.trim());
    }),
  );
  assert.deepEqual(crossed, [], "A line's name runs into its figures on a phone.");
  await phone.page.emulateMedia({ colorScheme: "dark" });
  await audit(phone.page, "390 dark");
  await phone.context.close();

  // A Read account granted only this year's event is not shown last year's.
  const reading = await open({ viewport: { width: 1360, height: 900 } }, later.ID, copied, reader, readerPassword);
  await reading.page.waitForLoadState("networkidle");
  assert.equal(await reading.page.locator("#event-statement.statement-compare").count(), 0);
  await reading.context.close();

  assert.deepEqual(errors, []);
  console.log("PASS last year's event beside the statement: each line and the result as last year's own page has it, a line's postings, 390 and 1360 pixels, not shown to an account without access to last year's event");
} finally {
  await browser.close();
}
