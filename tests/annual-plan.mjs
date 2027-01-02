// The plan for a fiscal year goes by the groups of the report for the general assembly: it begins with what each group came
// to the year before, stands beside the bookings, and in the report of the year before it below each group. A plan from
// before the groups names categories and is kept. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, onlineClient, unusedYears } from "./local-api.mjs";
import { sheetOf } from "./sheet.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient(), tag = randomUUID().slice(0, 8);
const [E, L] = await unusedYears(call, 8000, 9000, 2);
const op = (Kind, Date, Label, Amount) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date, Label, Amount, Method: "Überweisung" } });
const yearOf = async (y, ...ops) => {
  // Its name is text, whatever it holds.
  const year = await call("years", { Name: "Plan <i>" + y + "</i> " + tag, Starts: y + "-01-01", Ends: y + "-12-31" }), ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
  await call("online?event=" + ledger.ID, { Ops: ops });
  return { year, ledger };
};
const earlier = await yearOf(E, op("opening", E + "-01-01", "Opening balance", 100000), op("income", E + "-02-02", "Förderung Land", 80000), op("expense", E + "-03-03", "Kursgebühr", 20000), op("expense", E + "-04-04", "Treibstoff", 12000));
const later = await yearOf(L, op("income", L + "-02-02", "Förderung Land", 50000), op("expense", L + "-03-03", "Kursgebühr", 25000), op("expense", L + "-04-04", "Rechnung 4711", 3000));
const kept = async ({ year }) => { const { Revision, Grouped, Income, Expenses } = await call("years/budget?year=" + year.ID); return { Revision, Grouped, Income, Expenses }; };
// The plan is kept per year, with a revision against lost updates.
assert.deepEqual(await kept(later), { Revision: 0, Grouped: false, Income: {}, Expenses: {} });
await call("years/budget", { Year: later.year.ID, Revision: 1, Income: {}, Expenses: {}, Grouped: true }, 409);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [], plain = (text) => text.replace(/\s+/g, " ").trim();
const grants = "Grants from the municipality and the state", training = "Training and competitions";
async function opened(size, authorization = admin) {
  const context = await browser.newContext(size);
  assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), panel = page.locator("#budget"), form = page.locator("dialog[open] #budget-plan"), report = page.locator(".assembly-report");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const line = (name) => form.locator("[data-plan-group]").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
  return {
    context, page, dialog, panel, form, report, line, amount: (name) => line(name).locator("input"), end: async () => plain(await form.locator(".plan-end").innerText()),
    visit: async ({ year, ledger }, place = "Berichte") => {
      await page.goto("about:blank");
      await page.goto(origin + "/#" + encodeURIComponent(place) + "/" + year.ID + "/" + ledger.ID);
      await page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
    },
    rows: async (table) => (await panel.locator("table.budget").nth(table).locator("tbody tr, tfoot tr").allInnerTexts()).map(plain),
    fits: async (what, part) => {
      const found = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(found.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate((selector) => [document.querySelector(selector), document.documentElement].every((e) => e.scrollWidth <= e.clientWidth), part), what + " is wider than its place");
    },
  };
}
try {
  const at = await opened({ viewport: { width: 1280, height: 900 } }), { page, dialog, panel, form, report, amount } = at;
  await at.visit(later);
  await panel.getByText("No plan for this fiscal year yet.").waitFor();
  await panel.getByRole("button", { name: "Plan the year" }).click();
  await dialog.getByRole("heading", { name: "Plan for " + later.year.Name, exact: true }).waitFor();
  await form.getByText("The amounts of " + earlier.year.Name + " are suggested. Change only what will be different in " + later.year.Name + ".").waitFor();
  // Each group with what it came to the year before; one that only the new year has begins empty, and what has no group stands last.
  const typed = (side) => form.locator('[data-plan-side="' + side + '"] [data-plan-group]').evaluateAll((list) => list.map((tr) => [tr.querySelector("th").textContent, tr.querySelector("td").textContent.replace(/\s+/g, " "), tr.querySelector("input").value]));
  assert.deepEqual([await typed("in"), await typed("out")], [[[grants, "€ 800,00", "800,00"]], [[training, "€ 200,00", "200,00"], ["Vehicles and fuel", "€ 120,00", "120,00"], ["Other expenses", "—", ""]]]);
  assert.equal(await amount(grants).evaluate((input) => input === document.activeElement), true);
  // The year begins with what the one before it ended with.
  assert.equal(await at.end(), "Leaves at the end of the year € 1.960,00");
  await at.fits("the plan", "#entry-dialog");
  // What is no amount is marked and asked for again. A sum counts at once.
  await amount(grants).fill("12,3456");
  await amount(grants).press("Enter");
  await page.waitForFunction(() => document.querySelector('#budget-plan [aria-invalid="true"]') === document.activeElement);
  assert.deepEqual([await at.end(), (await kept(later)).Revision], ["Leaves at the end of the year —", 0]);
  await amount(grants).fill("900+50");
  assert.equal(await at.end(), "Leaves at the end of the year € 2.110,00");
  await amount("Vehicles and fuel").fill("");
  const further = form.locator("[data-plan-more]");
  await further.first().selectOption({ label: "Membership fees" });
  assert.equal(await amount("Membership fees").evaluate((input) => input === document.activeElement), true, "the new group waits for its amount");
  await page.keyboard.type("60");
  assert.equal(await further.first().locator("option", { hasText: "Membership fees" }).count(), 0);
  assert.equal(await at.end(), "Leaves at the end of the year € 2.290,00");
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.locator("#confirmation").filter({ hasText: "The plan is saved." }).waitFor();
  assert.deepEqual(await kept(later), { Revision: 1, Grouped: true, Income: { grants: 95000, members: 6000 }, Expenses: { training: 20000 } });

  // Beside the bookings: what was spent beyond the plan, or without one, says so.
  await panel.locator("tfoot").nth(1).waitFor();
  assert.deepEqual(await at.rows(0), [grants + " € 950,00 € 500,00 € 450,00", "Membership fees € 60,00 — € 60,00", "Total € 1.010,00 € 500,00 € 510,00"]);
  assert.deepEqual(await at.rows(1), [training + " € 200,00 € 250,00 −€ 50,00 Over plan", "Other expenses — € 30,00 −€ 30,00 Over plan", "Total € 200,00 € 280,00 −€ 80,00"]);
  assert.equal(plain(await panel.locator(".plan-end").innerText()), "Planned balance on 31 December € 2.290,00");
  await at.fits("the plan beside the bookings", "#budget");

  // Changed elsewhere while open: the amounts typed stay, and a second save replaces the plan with them.
  await panel.getByRole("button", { name: "Edit plan" }).click();
  await form.getByText("Write down what you expect for each group. What stays empty is not planned.").waitFor();
  await amount(grants).fill("900,00");
  await call("years/budget", { Year: later.year.ID, Revision: 1, Income: { grants: 70000 }, Expenses: { training: 20000 }, Grouped: true });
  // Where the year was closed after that, this is what it says.
  const closed = "The fiscal year or cashbook is closed. Reopen it before editing.";
  await page.route("**/api/years/budget", (route) => route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ message: closed }) }), { times: 1 });
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.getByText(closed).waitFor();
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.getByText("The plan was changed in the meantime. Your amounts are kept", { exact: false }).waitFor();
  assert.equal(await amount(grants).inputValue(), "900,00");
  await form.getByRole("button", { name: "Save plan" }).click();
  // The note of the first save may still show: the dialog closes only once this save is stored.
  await form.waitFor({ state: "detached" });
  await page.locator("#confirmation").filter({ hasText: "The plan is saved." }).waitFor();
  assert.deepEqual(await kept(later), { Revision: 3, Grouped: true, Income: { grants: 90000, members: 6000 }, Expenses: { training: 20000 } });

  // The report of the year before shows it below each group, and leads to it and back.
  await at.visit(earlier);
  await page.getByRole("button", { name: "For the general assembly" }).click();
  const bars = async () => (await report.locator(".assembly-groups li").allInnerTexts()).map(plain), named = "Plan " + later.year.Name + ": ", box = async () => plain(await report.locator(".assembly-plan").innerText());
  await report.locator(".assembly-plan").waitFor();
  assert.deepEqual(await bars(), [grants + " € 800,00 " + named + "€ 900,00", "Membership fees € 0,00 " + named + "€ 60,00", training + " € 200,00 " + named + "€ 200,00", "Vehicles and fuel € 120,00 " + named + "—"]);
  assert.equal(await box(), "Our plan for " + later.year.Name + " · Income € 960,00, expenses € 200,00 Planned balance on 31 December € 2.240,00");
  await at.fits("the report with the plan", "#entry-dialog");
  await report.getByRole("button", { name: "Change the plan for " + later.year.Name }).click();
  await amount("Membership fees").fill("70");
  await form.getByRole("button", { name: "Save plan" }).click();
  await report.getByText("€ 2.250,00").waitFor();
  assert.ok((await bars()).includes("Membership fees € 0,00 " + named + "€ 70,00"));
  await report.getByRole("button", { name: "Change the plan for " + later.year.Name }).click();
  await amount("Membership fees").fill("1");
  await form.getByRole("button", { name: "Cancel" }).click();
  await report.getByText("€ 2.250,00").waitFor();
  assert.deepEqual((await kept(later)).Income, { grants: 90000, members: 7000 });
  // While it is being saved, Cancel does nothing: the answer would draw over what came next.
  let letThrough;
  const waits = new Promise((done) => (letThrough = done));
  await page.route("**/api/years/budget", async (route) => { await waits; await route.continue(); }, { times: 1 });
  await report.getByRole("button", { name: "Change the plan for " + later.year.Name }).click();
  await amount(grants).fill("910");
  await form.getByRole("button", { name: "Save plan" }).click();
  await form.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await form.isVisible(), true);
  letThrough();
  await report.getByText("€ 2.260,00").waitFor();
  assert.deepEqual((await kept(later)).Income, { grants: 91000, members: 7000 });
  await report.getByRole("button", { name: "Change the plan for " + later.year.Name }).click();
  await amount(grants).fill("900");
  await form.getByRole("button", { name: "Save plan" }).click();
  await report.getByText("€ 2.250,00").waitFor();
  // Given up after somebody else has changed it, the report shows the plan as it is now.
  const change = async (members) => { const { Revision, ...plan } = await kept(later); await call("years/budget", { Year: later.year.ID, Revision, ...plan, Income: { ...plan.Income, members } }); };
  await report.getByRole("button", { name: "Change the plan for " + later.year.Name }).click();
  await amount("Membership fees").fill("2");
  await change(8000);
  await form.getByRole("button", { name: "Save plan" }).click();
  await page.getByText("The plan was changed in the meantime. Your amounts are kept", { exact: false }).waitFor();
  await form.getByRole("button", { name: "Cancel" }).click();
  await report.getByText("€ 2.260,00").waitFor();
  assert.ok((await bars()).includes("Membership fees € 0,00 " + named + "€ 80,00"));
  await change(7000);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await at.visit(earlier);
  await page.getByRole("button", { name: "For the general assembly" }).click();
  await report.getByText("€ 2.250,00").waitFor();
  // Shown large it is on one screen, whatever its shape.
  for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await report.getByRole("button", { name: "Show large" }).click();
    const sheet = page.locator(".assembly-page.large");
    await sheet.waitFor();
    await page.waitForTimeout(300);
    assert.ok(await sheet.evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth), width + " × " + height + " holds the report with its plan");
    await sheet.getByRole("button", { name: "Back" }).click();
    await sheet.waitFor({ state: "detached" });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Excel", exact: true }).click()]);
  const { cells, find } = sheetOf(await readFile(await file.path()));
  assert.equal(cells.get("B" + (Number(find("Our plan for " + later.year.Name).slice(1)) + 4)).v, 2250);
  await page.keyboard.press("Escape");

  // A plan from before the groups: what it names is a group by its name, or one of its own until it is given another one.
  await call("years/budget", { Year: earlier.year.ID, Revision: 0, Income: { Subsidy: 70000, "Festivals and events": 1000 }, Expenses: {} });
  await at.visit(earlier);
  await panel.locator("tfoot").nth(1).waitFor();
  assert.deepEqual(await at.rows(0), ["Subsidy € 700,00 — € 700,00", "Festivals and events € 10,00 — € 10,00", grants + " — € 800,00 —", "Total € 710,00 € 800,00 € 710,00"]);
  await panel.getByRole("button", { name: "Edit plan" }).click();
  await amount("Subsidy").fill("");
  await amount(grants).fill("800");
  await form.getByRole("button", { name: "Save plan" }).click();
  await form.waitFor({ state: "detached" });
  assert.deepEqual(await kept(earlier), { Revision: 2, Grouped: true, Income: { grants: 80000, events: 1000 }, Expenses: {} });
  // What is booked in the year before counts as soon as the plan is shown again, without loading the page anew.
  const turn = ({ year, ledger }) => page.goto(origin + "/#Berichte/" + year.ID + "/" + ledger.ID), ends = (amount) => panel.getByText("€ " + amount, { exact: true }).waitFor();
  await turn(later);
  await ends("2.250,00");
  await turn(earlier);
  await panel.getByText("€ 800,00").first().waitFor();
  await call("online?event=" + earlier.ledger.ID, { Ops: [op("expense", E + "-05-05", "Treibstoff", 4000)] });
  await turn(later);
  await ends("2.210,00");
  await at.context.close();

  // On a phone it stands on the overview, folded, and nothing is wider than the screen.
  const phone = await opened({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await phone.visit(later, "Übersicht");
  await phone.panel.locator("summary").tap();
  await phone.panel.locator("tfoot").nth(1).waitFor();
  assert.deepEqual(await phone.rows(0), [grants + " € 900,00 € 500,00 € 400,00", "Membership fees € 70,00 — € 70,00", "Total € 970,00 € 500,00 € 470,00"]);
  await phone.fits("the plan beside the bookings on a phone", "#budget");
  assert.ok(await phone.panel.locator(".list").evaluateAll((lists) => lists.every((list) => list.scrollWidth <= list.clientWidth)), "no table scrolls sideways");
  await phone.panel.getByRole("button", { name: "Edit plan" }).tap();
  await phone.line(grants).waitFor();
  await phone.fits("the plan on a phone", "#entry-dialog");
  await phone.context.close();

  // An auditor reads the plan of the year they were given. Of the year before they know nothing, or one event alone, and
  // the one before that is not the year before.
  const password = randomUUID(), fest = await call("events", { Name: "Fest " + tag, Year: earlier.year.ID, Starts: E + "-06-01", Ends: E + "-06-02" }), first = await yearOf(E - 1, op("opening", E - 1 + "-01-01", "Opening balance", 50000));
  for (const [i, more] of [[], [fest.ID]].entries()) {
    const Login = "plan-audits-" + i + "-" + tag;
    await call("admin/users", { Action: "create", Login, Label: "", Role: "Audit", Password: password, Reason: "Audit of a year", CurrentPassword: testPassword(), Events: [later.ledger.ID, first.ledger.ID, ...more] });
    const audits = await opened({ viewport: { width: 1280, height: 900 } }, basic(Login, password));
    await audits.visit(later);
    await audits.panel.locator("tfoot").nth(1).waitFor();
    assert.deepEqual(await audits.rows(0), [grants + " € 900,00 € 500,00 € 400,00", "Membership fees € 70,00 — € 70,00", "Total € 970,00 € 500,00 € 470,00"]);
    // Nobody tells them what the year began with, so the page does not say what it is to end with.
    assert.deepEqual([await audits.panel.locator(".plan-end").count(), await audits.panel.getByRole("button").count()], [0, 0]);
    await audits.page.getByRole("button", { name: "For the general assembly" }).click();
    await audits.report.getByRole("heading", { name: "Cash report " + later.year.Name }).waitFor();
    for (const { year } of [earlier, first]) assert.equal(await audits.dialog.getByText(year.Name).count(), 0);
    // The plan for a year after one that is missing is not the plan for the next one.
    await audits.page.keyboard.press("Escape");
    await audits.visit(first);
    await audits.page.getByRole("button", { name: "For the general assembly" }).click();
    await audits.report.getByRole("heading", { name: "Cash report " + first.year.Name }).waitFor();
    assert.equal(await audits.dialog.getByText(later.year.Name).count(), 0);
    await audits.context.close();
  }
  assert.deepEqual(errors, []);
  console.log("PASS the plan goes by the groups, begins with last year's amounts and stands beside the bookings and in the report");
} finally {
  await browser.close();
}
