// The report for the general assembly says where a fiscal year's money came from
// and what it was spent on. What BONFIRE does not recognize gets its group with a
// tap. It can be shown large and saved as a PDF and an Excel file, and sets the
// year beside the two before it, its events and its balances. Every name and
// amount here is invented.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { disposableProject, onlineClient, unusedYears } from "./local-api.mjs";
import { sheetOf } from "./sheet.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

// The legacy cashbook below is written into the database of the disposable
// stack, which COMPOSE_PROJECT_NAME names (docs/testing.md); checked against
// BONFIRE_URL before anything is signed in or made.
const project = disposableProject();
const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const found = await unusedYears(call, 7000, 8000, 3);
const made = [];
for (const [i, y] of found.entries()) {
  // Its name is text, whatever it holds.
  const year = await call("years", { Name: "Assembly <i>" + y + "</i> " + tag, Starts: y + "-01-01", Ends: y + "-12-31" });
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
// Of the last year's further bookings BONFIRE knows two by their words, in German as the books are kept.
const op = (Kind, day, Label, Amount, Payee) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: lastYear + day, Label, Amount, Method: "Überweisung", ...(Payee ? { Fields: { issuer: Payee } } : {}) } });
const lastLedger = (await call("events?year=" + last.ID)).find((e) => e.General), parts = op("expense", "-06-02", "Kleinteile <b>Lager</b>", 4200, "Baumarkt Beispiel"), lump = op("income", "-06-03", "Sammelbuchung", 90000), fuel = op("expense", "-06-01", "Treibstoff", 12000);
await call("online?event=" + lastLedger.ID, { Ops: [op("opening", "-01-01", "Opening balance", 500000), fuel, op("income", "-07-01", "Sommerfest", 60000), parts, lump] });
const choices = () => call("report-groups?event=" + lastLedger.ID);
// The page shows a choice at once and sends it then.
const kept = async (wanted) => {
  for (let i = 0; i < 50 && !isDeepStrictEqual(await choices(), wanted); i++) await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(await choices(), wanted);
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const plain = (text) => text.replace(/\s+/g, " ").trim();
async function opened(options) {
  const context = await browser.newContext(options), page = await context.newPage(), dialog = page.locator("dialog[open]");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + encodeURIComponent("Berichte") + "/" + last.ID + "/" + lastLedger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  return {
    context, page, dialog, report: page.locator(".assembly-report"), choose: page.locator(".assembly-choose"),
    tiles: async () => (await page.locator(".assembly-figures > p").allInnerTexts()).map(plain),
    bars: (side) => page.locator(".assembly-groups ." + side + " li").evaluateAll((list) => list.map((li) => {
      const track = li.querySelector("i");
      return [li.querySelector("span").textContent, li.querySelector("b").textContent.replace(/\s+/g, " "), Math.round((Number.parseFloat(getComputedStyle(track, "::before").width) / track.clientWidth) * 1000) / 10];
    })),
    booking: (label) => page.locator(".assembly-choose > ul > li").filter({ hasText: label }),
    fits: async (what) => {
      const found = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(found.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => { const d = document.querySelector("#entry-dialog"); return d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), what + " is wider than the screen");
    },
    saved: async (button) => {
      const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button, exact: true }).click()]);
      return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
    },
  };
}
const openReport = async ({ page, report }) => {
  await page.getByRole("button", { name: "For the general assembly" }).click();
  await report.waitFor();
};
try {
  const at = await opened({ viewport: { width: 1280, height: 900 } }), { page, dialog, report, choose } = at;
  await openReport(at);
  await dialog.getByRole("heading", { name: "Report for the general assembly · " + last.Name }).waitFor();
  await dialog.getByRole("heading", { name: "Cash report " + last.Name, exact: true }).waitFor();
  await dialog.getByText("Provisional: this fiscal year is not closed yet.").waitFor();
  // The categories are groups by their names, the event of the summer and the fuel are recognized, the rest is "other".
  assert.deepEqual(await at.tiles(), ["Balance on 1 January € 5.000,00", "Income + € 4.500,00", "Expenses − € 1.112,00", "Balance on 31 December € 8.388,00"]);
  assert.deepEqual(await at.bars("in"), [["Subsidy", "€ 3.000,00", 100], ["Festivals and events", "€ 600,00", 20], ["Other income", "€ 900,00", 30]]);
  assert.deepEqual(await at.bars("out"), [["Training", "€ 900,00", 30], ["Vehicles and fuel", "€ 120,00", 4], ["Other expenses", "€ 92,00", 3.1]]);
  await dialog.getByText("3 of 7 bookings have no group yet and count as “Other”.").waitFor();
  await at.fits("the report");

  // A tap gives a booking its group, a second one takes it back. What was recognized stays as it is.
  await dialog.getByRole("button", { name: "Choose their groups" }).click();
  await choose.waitFor();
  assert.equal(plain(await choose.locator("[data-known]").innerText()), "2 of 7 bookings were recognized by BONFIRE from their words. 3 still have no group:");
  assert.deepEqual((await choose.locator("> ul > li > p:first-child").allInnerTexts()).map(plain), ["Synthetic expense −€ 50,00", "Kleinteile <b>Lager</b> −€ 42,00", "Sammelbuchung € 900,00"]);
  const small = at.booking("Kleinteile"), vehicles = small.getByRole("button", { name: "Vehicles" });
  await vehicles.click();
  await page.waitForFunction(() => document.querySelector("[data-known]").textContent.includes("2 still have no group"));
  assert.equal(await vehicles.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Vehicles", "the focus stays on the group");
  await kept({ [parts.Target]: "vehicles" });
  await vehicles.click();
  await page.waitForFunction(() => document.querySelector("[data-known]").textContent.includes("3 still have no group"));
  await kept({});
  // One that is not among the three stands in the list, which then shows it as chosen.
  await small.getByLabel("Another group").selectOption({ label: "Office, phone and internet" });
  await page.waitForFunction(() => document.querySelector("[data-known]").textContent.includes("2 still have no group"));
  assert.equal(await small.locator("select.chosen").evaluate((list) => list.selectedOptions[0].text), "Office, phone and internet");
  // Two taps one after the other are both kept, in their order.
  const lumpSum = at.booking("Sammelbuchung");
  await page.evaluate(() => { const [first, second] = [...document.querySelectorAll(".assembly-choose > ul > li")].find((li) => li.textContent.includes("Sammelbuchung")).querySelectorAll("[data-group]"); first.click(); second.click(); });
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]') && document.querySelector("[data-known]").textContent.includes("One still has no group"));
  const [, second] = await lumpSum.locator("[data-group]").evaluateAll((list) => list.map((b) => [b.dataset.group, b.getAttribute("aria-pressed")]));
  assert.equal(second[1], "true");
  const both = { [parts.Target]: "office", [lump.Target]: second[0] };
  await kept(both);
  // Every group with its bookings: what BONFIRE found can be changed there too, and given back to it.
  await choose.getByText("All groups with their bookings").click();
  const fold = (name) => choose.locator("[data-group-of]").filter({ has: page.locator("summary > span", { hasText: name }) });
  const regroup = async (from, label) => {
    await fold(from).locator("summary").click();
    const list = fold(from).locator("li", { hasText: "Treibstoff" }).getByLabel("Group");
    await list.focus();
    await list.selectOption({ label });
  };
  const focused = () => page.evaluate(() => document.activeElement.closest("summary")?.querySelector("span").textContent);
  await regroup("Vehicles and fuel", "Office, phone and internet");
  await kept({ ...both, [fuel.Target]: "office" });
  // It went into a group that is folded, and the one it was in is gone: the focus is on the first group, not lost.
  assert.equal(await focused(), await choose.locator("[data-group-of] summary > span").first().innerText());
  // From a group that has another booking: the focus stays on that group.
  await regroup("Office, phone and internet", "Youth brigade");
  await kept({ ...both, [fuel.Target]: "youth" });
  assert.equal(await focused(), "Office, phone and internet");
  await regroup("Youth brigade", "Let BONFIRE decide");
  await fold("Vehicles and fuel").waitFor();
  await kept(both);
  await at.fits("the groups");
  // Deleted by somebody else meanwhile: the choice is taken back and says why.
  const rest = at.booking("Synthetic expense");
  await page.route("**/api/report-groups", (route) => route.fulfill({ status: 410, contentType: "application/json", body: JSON.stringify({ message: "This booking was deleted meanwhile. Open the report again." }) }));
  await rest.locator("[data-group]").first().click();
  await dialog.locator("#entry-error").getByText("This booking was deleted meanwhile. Open the report again.").waitFor();
  assert.equal(await rest.locator('[aria-pressed="true"]').count(), 0);
  await page.unroute("**/api/report-groups");
  await page.getByRole("button", { name: "To the report" }).click();
  await dialog.getByText("1 of 7 bookings has no group yet and counts as “Other”.").waitFor();
  assert.ok((await at.bars("out")).some(([name, amount]) => name === "Office, phone and internet" && amount === "€ 42,00"));
  assert.equal(await dialog.evaluate((d) => d.scrollTop), 0);

  // Large, for the projector. Esc ends that, and only then closes the report.
  for (const ended of ["Escape", "Back"]) {
    await page.getByRole("button", { name: "Show large" }).click();
    await page.locator(".assembly-page.large").waitFor();
    await page.waitForFunction(() => { const box = document.querySelector(".assembly-page.large").getBoundingClientRect(); return box.top === 0 && box.left === 0 && Math.round(box.width) === innerWidth && Math.round(box.height) === innerHeight; });
    assert.equal(await page.locator(".assembly-page.large").evaluate((sheet) => sheet.scrollHeight <= sheet.clientHeight), true, "it fits on one screen");
    if (ended === "Escape") await page.evaluate(() => document.exitFullscreen?.().catch(() => {})).then(() => page.waitForTimeout(100)).then(() => page.locator(".assembly-page.large").count()).then((left) => left && page.keyboard.press("Escape"));
    else await page.getByRole("button", { name: "Back" }).click();
    await page.waitForFunction(() => !document.querySelector(".assembly-page.large"));
    assert.equal(await report.isVisible(), true);
  }

  // To hand out: the page as it is shown, with the other years behind it.
  const pdf = await at.saved("Save as PDF");
  const fileName = "Cash report " + last.Name.replace(/[<>/]+/g, "_");
  assert.equal(pdf.name, fileName + ".pdf");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), read = await getDocument({ data: new Uint8Array(pdf.bytes), verbosity: 0 }).promise;
  const [first2, next] = await Promise.all([1, 2].map(async (n) => (await (await read.getPage(n)).getTextContent()).items.map((item) => plain(item.str)).filter(Boolean)));
  for (const text of ["Where the money came from", "Subsidy", "€ 3.000,00", "Office, phone and internet", "€ 8.388,00"]) assert.ok(first2.includes(text), text);
  for (const text of ["The years side by side", first.Name, "Assembly fete " + tag, "Unreimbursed expenses"]) assert.ok(next.join(" ").includes(text), text);
  const excel = await at.saved("Excel"), sheet = sheetOf(excel.bytes), list = sheetOf(excel.bytes, 2);
  assert.equal(excel.name, fileName + ".xlsx");
  assert.deepEqual([sheet.cells.get("B" + sheet.find("Office, phone and internet").slice(1)).v, sheet.cells.get("B" + sheet.find("Balance on 31 December").slice(1)).v], [42, 8388]);
  assert.equal(list.cells.get("E" + list.find("Kleinteile <b>Lager</b>").slice(1)).v, "Office, phone and internet");

  // The year beside the two before it.
  await dialog.getByText("Compare with the years before").click();
  const columns = await dialog.locator("table").first().locator("thead th").allInnerTexts();
  assert.deepEqual(columns.slice(1), [last.Name, made[1].Name, first.Name]);
  const row = async (table, label) => (await dialog.locator("table").nth(table).locator("tr", { has: page.locator("th", { hasText: label }) }).first().locator("td").allInnerTexts()).map(plain);
  assert.deepEqual(await row(0, "Income"), ["€ 4.500,00", "€ 2.500,00", "€ 1.000,00"]);
  assert.deepEqual(await row(0, "Net result"), ["€ 3.388,00", "€ 1.850,00", "€ 650,00"]);
  // Nobody entered what the older years began with.
  assert.deepEqual(await row(0, "Closing balance"), ["€ 8.388,00", "—", "—"]);
  assert.deepEqual(await row(1, "Subsidy"), ["€ 3.000,00", "€ 2.500,00", "€ 1.000,00"]);
  assert.deepEqual(await row(2, "Other expenses"), ["€ 50,00", "€ 50,00", "€ 50,00"]);
  // The event's row: no receipts or costs yet, the outlay unreimbursed, and a result lowered by it.
  const events = dialog.locator("table").nth(3);
  assert.deepEqual((await events.locator("thead th").allInnerTexts()).slice(1), ["Receipts", "Costs", "Unreimbursed expenses", "Result"]);
  assert.deepEqual(await row(3, "Assembly fete " + tag), ["€ 0,00", "€ 0,00", "€ 25,00", "-€ 25,00"]);
  // Printing shows the report alone.
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator("main").isVisible(), false);
  assert.equal(await page.locator(".assembly-page").isVisible(), true);
  assert.equal(await dialog.getByRole("button", { name: "Save as PDF" }).isVisible(), false);
  await at.context.close();

  // On a phone one thing stands below the other, in German as in English.
  const phone = await opened({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
  await openReport(phone);
  await phone.fits("the report on a phone");
  await phone.page.getByRole("button", { name: "Choose their groups" }).click();
  await phone.choose.waitFor();
  assert.equal(await phone.dialog.evaluate((d) => d.scrollTop), 0, "the list begins at its top");
  await phone.fits("the groups on a phone");
  await phone.page.evaluate(() => localStorage.setItem("bonfire-language", "de"));
  await phone.page.reload();
  await phone.page.getByRole("button", { name: "Für die Hauptversammlung" }).click();
  await phone.report.waitFor();
  const texts = plain(await phone.report.innerText());
  for (const text of ["Kassabericht " + last.Name, "1. Jänner bis 31. Dezember " + lastYear, "Stand am 1. Jänner", "Woher das Geld kam", "Wofür wir es ausgegeben haben", "Feste und Veranstaltungen", "Büro, Telefon und Internet", "1 von 7 Buchungen hat noch keine Gruppe"]) assert.ok(texts.includes(text), text);
  await phone.context.close();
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
  await planned.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + last.ID + "/" + lastLedger.ID);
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
console.log("PASS the general assembly report says where the money came from, takes a group with a tap and sets the year beside the two before it");
