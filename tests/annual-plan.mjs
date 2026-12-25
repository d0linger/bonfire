// The general cashbook's plan for a fiscal year stands beside the bookings on
// its overview, per category, and can start from last year's actual figures.
// An expense over plan says so. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [E, L] = await unusedYears(call, 8000, 9000, 2);
const yearOf = async (y) => {
  const year = await call("years", { Name: "Plan " + y + " " + tag, Starts: y + "-01-01", Ends: y + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
  return { year, ledger };
};
const op = (Kind, Date, Amount, Category) => ({
  ID: randomUUID(), Kind, Target: randomUUID(), Base: 0,
  Data: { Date, Label: "Synthetic " + Kind, Amount, Method: "Überweisung", Category },
});
const earlier = await yearOf(E), later = await yearOf(L);
await call("online?event=" + earlier.ledger.ID, { Ops: [op("income", E + "-02-02", 80000, "Subsidy"), op("expense", E + "-03-03", 20000, "Training")] });
await call("online?event=" + later.ledger.ID, { Ops: [op("income", L + "-02-02", 50000, "Subsidy"), op("expense", L + "-03-03", 25000, "Training")] });

// The plan is kept per year, with a revision against lost updates.
const empty = await call("years/budget?year=" + later.year.ID);
assert.deepEqual([empty.Revision, empty.Income, empty.Expenses], [0, {}, {}]);
await call("years/budget", { Year: later.year.ID, Revision: 1, Income: {}, Expenses: {} }, 409);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + later.year.ID + "/" + later.ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  const panel = page.locator("#budget");
  await panel.getByText("No plan for this fiscal year yet.").waitFor();
  await panel.getByRole("button", { name: "Plan the year" }).click();
  const form = page.locator("dialog[open] #budget-plan");
  await form.getByRole("button", { name: "Fill in last year's actual figures" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#budget-plan input")].some((i) => i.value === "800,00"));
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.locator("#confirmation").filter({ hasText: "The plan is saved." }).waitFor();
  const cells = async (label) => (await panel.locator("tr", { has: page.locator("th", { hasText: label }) }).first().locator("td").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  await panel.getByRole("heading", { name: "Plan and actual" }).waitFor();
  assert.deepEqual((await cells("Subsidy")).slice(0, 3), ["€ 800,00", "€ 500,00", "€ 300,00"]);
  assert.deepEqual((await cells("Training")).slice(0, 3), ["€ 200,00", "€ 250,00", "-€ 50,00 Over plan"]);
  // Changed elsewhere while open: the amounts typed stay, and a second save
  // replaces the plan with them.
  await panel.getByRole("button", { name: "Edit plan" }).click();
  const subsidy = form.locator('[name^="Income-amount-"]').first();
  // Last year's figure takes the place of a sum typed before, with its line.
  await subsidy.fill("1+2");
  await subsidy.press("Tab");
  await form.locator(".amount-note").getByText("1+2 = € 3,00").waitFor();
  await form.getByRole("button", { name: "Fill in last year's actual figures" }).click();
  await page.waitForFunction(() => document.querySelector('#budget-plan [name^="Income-amount-"]').value === "800,00");
  assert.equal(await form.locator(".amount-note").count(), 0);
  await subsidy.fill("900,00");
  await call("years/budget", { Year: later.year.ID, Revision: 1, Income: { Subsidy: 70000 }, Expenses: { Training: 20000 } });
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.getByText("The plan was changed in the meantime. Your amounts are kept", { exact: false }).waitFor();
  assert.equal(await subsidy.inputValue(), "900,00");
  await form.getByRole("button", { name: "Save plan" }).click();
  // The note of the first save may still show: the dialog closes only once
  // this save is stored.
  await form.waitFor({ state: "detached" });
  await page.locator("#confirmation").filter({ hasText: "The plan is saved." }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
const saved = await call("years/budget?year=" + later.year.ID);
assert.deepEqual([saved.Revision, saved.Income, saved.Expenses], [3, { Subsidy: 90000 }, { Training: 20000 }]);
console.log("PASS the cashbook's plan stands beside its bookings and starts from last year");
