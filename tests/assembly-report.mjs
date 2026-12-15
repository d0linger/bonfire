// The report for the general assembly sets a fiscal year beside the two
// before it: the cashbook's income and expenses, by category too, the events
// and the balances. It prints alone. Every name and amount here is invented.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// The legacy cashbook below is written into the database of the disposable
// stack, which COMPOSE_PROJECT_NAME names (docs/testing.md); checked before
// any fixture is made.
const project = process.env.COMPOSE_PROJECT_NAME;
assert.match(project || "", /^bonfire-/, "Set COMPOSE_PROJECT_NAME to the disposable stack's Compose project.");
const found = await unusedYears(call, 7000, 8000, 3);
const made = [];
for (const [i, y] of found.entries()) {
  const year = await call("years", { Name: "Assembly " + y + " " + tag, Starts: y + "-01-01", Ends: y + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
  const op = (Kind, Amount, Category) => ({
    ID: randomUUID(), Kind, Target: randomUUID(), Base: 0,
    Data: { Date: y + "-03-0" + (made.length + 1), Label: "Synthetic " + Kind, Amount, Method: "Überweisung", Category },
  });
  await call("online?event=" + ledger.ID, {
    Ops: [op("income", 100000 * (i + 1), "Subsidy"), op("expense", 30000 * (i + 1), "Training"), op("expense", 5000, "")],
  });
  made.push(year);
}
const [first, , last] = made;
// The middle year also holds an older general cashbook assigned to it, which
// counts in the report as the year's own does; the newest year, which other
// suites open by default, keeps one. The last year has an event with a
// private outlay not yet reimbursed.
const middle = made[1], middleYear = middle.Starts.slice(0, 4), lastYear = last.Starts.slice(0, 4);
// An online installation creates no cashbook outside a fiscal year: one comes
// from older data, as the database holds it.
const older = { ID: randomUUID() };
execFileSync("docker", ["compose", "-p", project, "exec", "-T", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
  "-U", "bonfire", "-d", "bonfire", "-v", "id=" + older.ID, "-v", "name=Older cashbook " + tag, "-v", "day=" + middleYear + "-04-01"],
  { input: "INSERT INTO events(id,name,starts,ends,accounts,general_ledger) VALUES(:'id'::uuid,:'name',:'day'::date,:'day'::date,false,true);" });
await call("online?event=" + older.ID, {
  Ops: [{ ID: randomUUID(), Kind: "income", Target: randomUUID(), Base: 0, Data: { Date: middleYear + "-04-01", Label: "Synthetic older income", Amount: 50000, Method: "Überweisung", Category: "Subsidy" } }],
});
await call("years/assign", { Year: middle.ID, Event: older.ID });
const fete = await call("events", { Year: last.ID, Name: "Assembly fete " + tag, Starts: lastYear + "-05-01", Ends: lastYear + "-05-01" });
await call("online?event=" + fete.ID, {
  Ops: [{ ID: randomUUID(), Kind: "outlay", Target: randomUUID(), Base: 0, Data: { Date: lastYear + "-05-01", Label: "Synthetic outlay", Amount: 2500 } }],
});

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const ledger = (await call("events?year=" + last.ID)).find((e) => e.General);
  await page.goto(origin + "/#Perioden/" + last.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.getByRole("button", { name: "Report for the general assembly" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("heading", { name: "Report for the general assembly · " + last.Name }).waitFor();
  await dialog.getByText("Provisional: this fiscal year is not closed yet.").waitFor();
  const columns = await dialog.locator("table").first().locator("thead th").allInnerTexts();
  assert.deepEqual(columns.slice(1), [last.Name, made[1].Name, first.Name]);
  const row = async (table, label) => (await dialog.locator("table").nth(table).locator("tr", { has: page.locator("th", { hasText: label }) }).first().locator("td").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  assert.deepEqual(await row(0, "Income"), ["€ 3.000,00", "€ 2.500,00", "€ 1.000,00"]);
  assert.deepEqual(await row(0, "Net result"), ["€ 2.050,00", "€ 1.850,00", "€ 650,00"]);
  assert.deepEqual(await row(1, "Subsidy"), ["€ 3.000,00", "€ 2.500,00", "€ 1.000,00"]);
  // The event's row: no receipts or costs yet, the outlay unreimbursed, and a result lowered by it.
  const events = dialog.locator("table").nth(3);
  assert.deepEqual((await events.locator("thead th").allInnerTexts()).slice(1), ["Receipts", "Costs", "Unreimbursed expenses", "Result"]);
  assert.deepEqual(await row(3, "Assembly fete " + tag), ["€ 0,00", "€ 0,00", "€ 25,00", "-€ 25,00"]);
  assert.deepEqual(await row(2, "Without category"), ["€ 50,00", "€ 50,00", "€ 50,00"]);
  // Printing shows the report alone.
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator("main").isVisible(), false);
  assert.equal(await dialog.locator("table").first().isVisible(), true);
  assert.equal(await dialog.getByRole("button", { name: "Print" }).isVisible(), false);
  if (process.env.BONFIRE_SCREENSHOT) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOT, fullPage: true });
  // The plan's actual figures, and those filled in from the year before,
  // count every general cashbook of the year, the older one assigned too.
  await call("years/budget", { Year: middle.ID, Revision: 0, Income: { Subsidy: 100 }, Expenses: {} });
  const own = (await call("events?year=" + middle.ID)).find((e) => e.General && e.ID !== older.ID);
  const planned = await browser.newPage();
  planned.on("pageerror", (error) => errors.push(error.message));
  planned.setDefaultTimeout(15000);
  await planned.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + middle.ID + "/" + own.ID);
  await planned.locator("#login [name=user]").fill("leitung");
  await planned.locator("#login [name=pass]").fill(testPassword());
  await planned.locator("#login button:not([type=button])").click();
  const subsidy = planned.locator("#budget table.budget").first().locator("tr").filter({ hasText: "Subsidy" });
  assert.match(await subsidy.locator("td").nth(1).innerText(), /^€\s2\.500,00$/);
  await planned.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + last.ID + "/" + ledger.ID);
  // The last year has no plan yet: its own button, not the middle year's
  // still on the page while the new one is drawn.
  await planned.getByRole("button", { name: "Plan the year" }).click();
  await planned.getByRole("button", { name: "Fill in last year's actual figures" }).click();
  await planned.waitForFunction(() => [...document.querySelectorAll('#budget-plan [name^="Income-name-"]')].some((i) => i.value === "Subsidy" &&
    document.querySelector('#budget-plan [name="' + i.name.replace("-name-", "-amount-") + '"]').value === "2500,00"));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS the general assembly report sets the year beside the two before it and prints alone");
