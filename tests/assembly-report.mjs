// The report for the general assembly sets a fiscal year beside the two
// before it: the cashbook's income and expenses, by category too, the events
// and the balances. It prints alone. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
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
  assert.deepEqual(await row(0, "Income"), ["€ 3.000,00", "€ 2.000,00", "€ 1.000,00"]);
  assert.deepEqual(await row(0, "Net result"), ["€ 2.050,00", "€ 1.350,00", "€ 650,00"]);
  assert.deepEqual(await row(1, "Subsidy"), ["€ 3.000,00", "€ 2.000,00", "€ 1.000,00"]);
  assert.deepEqual(await row(2, "Without category"), ["€ 50,00", "€ 50,00", "€ 50,00"]);
  // Printing shows the report alone.
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator("main").isVisible(), false);
  assert.equal(await dialog.locator("table").first().isVisible(), true);
  assert.equal(await dialog.getByRole("button", { name: "Print" }).isVisible(), false);
  if (process.env.BONFIRE_SCREENSHOT) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOT, fullPage: true });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS the general assembly report sets the year beside the two before it and prints alone");
