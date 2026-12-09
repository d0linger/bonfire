// A historical workbook is reviewed in one place: the cashbook sheet and the
// rows still to review come first, totals, balances and counts are no booking,
// checked rows are imported together, a formula's stored value only after a
// tick, and a row left out deliberately keeps its reason.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient(), tag = randomUUID().slice(0, 8);
const year = await call("years", { Name: "Import review " + tag, Starts: "2863-01-01", Ends: "2863-12-31" });
const ledger = (await call("events")).find((e) => e.Year === year.ID && e.General);
assert.ok(ledger, "The fiscal year needs its general cashbook.");

const text = (ref, value) => '<c r="' + ref + '" t="inlineStr"><is><t>' + value + "</t></is></c>";
const num = (ref, value) => '<c r="' + ref + '"><v>' + value + "</v></c>";
const formula = (ref, f, value) => '<c r="' + ref + '"><f>' + f + "</f><v>" + value + "</v></c>";
const sheet = (rows) =>
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
  rows.map((cells, i) => '<row r="' + (i + 1) + '">' + cells.join("") + "</row>").join("") + "</sheetData></worksheet>";
const names = ["Zählung", "Kassabuch", "Notizen", "Buchungen Mai"];
const head = [text("A1", "Datum"), text("B1", "Beschreibung"), text("C1", "Einnahmen"), text("D1", "Ausgaben")];
const workbook = Buffer.from(zipSync({
  "xl/workbook.xml": strToU8(
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((name, i) => '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets></workbook>"),
  "xl/_rels/workbook.xml.rels": strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join("") +
      "</Relationships>"),
  "xl/worksheets/sheet1.xml": strToU8(sheet([
    [text("A1", "Schein"), text("B1", "Anzahl"), text("C1", "Betrag")],
    [text("A2", "50 €"), num("B2", 3), num("C2", 150)],
  ])),
  "xl/worksheets/sheet2.xml": strToU8(sheet([
    head,
    [text("A2", "01.05."), text("B2", "Practice sale " + tag), num("C2", 12.5), '<c r="D2"/>'],
    [text("A3", "02.05."), text("B3", "Practice purchase " + tag), '<c r="C3"/>', num("D3", 4)],
    [text("A4", "03.05."), text("B4", "Shared practice cost " + tag), formula("C4", "3*2.5", "7.5")],
    [text("A5", "31.05."), text("B5", "Kassastand"), num("C5", 16)],
  ])),
  "xl/worksheets/sheet3.xml": strToU8(sheet([head, [text("A2", "04.05."), text("B2", "Practice note " + tag), num("C2", 1)]])),
  // A sale of leftover stock or from stock is no balance, coins bought are no
  // count, a sum within its own row is no total, even naming its sheet or
  // quoting a range, while a sum over a whole column is, and a few counted notes on a sheet named as the cashbook leave its
  // bookings to review.
  "xl/worksheets/sheet4.xml": strToU8(sheet([
    head,
    [text("A2", "06.05."), text("B2", "Verkauf Restbestand"), num("C2", 5)],
    [text("B3", "50 €"), num("C3", 100)],
    [text("B4", "20 €"), num("C4", 40)],
    [text("B5", "10 €"), num("C5", 30)],
    [text("A6", "07.05."), text("B6", "Verkauf aus Bestand"), num("C6", 4)],
    [text("A7", "08.05."), text("B7", "Kauf Münzen für Tombola"), '<c r="C7"/>', num("D7", 3)],
    [text("A8", "09.05."), text("B8", "Ticketverkauf"), formula("C8", "SUM('Buchungen Mai'!B8:B8,2,IF(1=1,3,&quot;A:A&quot;))", "5")],
    [text("A9", "10.05."), text("B9", "Veranstaltungen"), formula("C9", "SUM(Kassabuch!C:C)", "20")],
    // A shared formula stored without its text stays to be recorded by hand,
    // and a sum over a table's column is a total.
    [text("A10", "11.05."), text("B10", "Spende"), '<c r="C10"><f t="shared" si="0"/><v>5</v></c>'],
    [text("A11", "12.05."), text("B11", "Abendkassa"), formula("C11", "SUM(Tabelle1[Betrag])", "9")],
  ])),
}));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await openSidebar(page);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await settled(page);
  await openSidebar(page);
  const organization = page.locator("#admin-navigation").getByRole("button", { name: "Organization", exact: true });
  if (!(await organization.isVisible())) await page.locator("#admin-navigation summary").click();
  await organization.click();
  await settled(page);
  await page.getByRole("button", { name: "Data exchange", exact: true }).click();
  await settled(page);

  const review = async () => {
    await page.locator("#preview [name=sourceRole]").selectOption("D1");
    await page.locator("#preview [name=year]").fill("2863");
    await page.locator("#preview [name=file]").setInputFiles({ name: "practice.xlsx", mimeType: "application/octet-stream", buffer: workbook });
    await page.locator("#preview button:not([type=button])").click();
    await settled(page);
  };
  const shown = () => page.locator("#importBulk tr td:nth-child(2)").allInnerTexts();
  await review();
  // The cashbook sheet and its rows to review come first.
  assert.equal(await page.locator("[name=importSheet]").inputValue(), "Kassabuch");
  assert.equal(await page.locator("[name=importStatus]").inputValue(), "review");
  assert.deepEqual(await shown(), ["Kassabuch!C2", "Kassabuch!D3", "Kassabuch!C4"]);
  // The formula row waits for its own review; the two others are ticked together.
  assert.equal(await page.locator('#importBulk [name="pick"]').count(), 2);
  await page.getByRole("button", { name: "Tick all rows shown", exact: true }).click();
  await page.locator("#importBulk [name=reason]").fill("Checked against the paper cashbook");
  await page.getByRole("button", { name: "Import ticked rows", exact: true }).click();
  await settled(page);
  await page.getByText("2 of 2 rows imported.", { exact: true }).waitFor();
  assert.deepEqual(await shown(), ["Kassabuch!C4"]);

  // The formula's stored value is imported only once the person ticks that they checked it.
  const openRowDialog = async (name) => {
    await page.locator('[data-open-form="' + name + '"]').click();
    const form = page.locator("#entry-dialog #" + name);
    await form.waitFor();
    return form;
  };
  const choose = async (form, place) => {
    const value = await form.locator("[name=ix] option").evaluateAll(
      (options, wanted) => options.find((o) => o.textContent.startsWith(wanted))?.value, place);
    assert.ok(value, place + " is not offered.");
    await form.locator("[name=ix]").selectOption(value);
  };
  let form = await openRowDialog("importRow");
  await choose(form, "Kassabuch!C4");
  await form.locator("[name=reason]").fill("Formula checked: three times 2.50");
  await form.locator("button:not([type=button])").click();
  await page.locator("#entry-dialog .entry-error").getByText("Check the formula and its stored value, then tick the confirmation.").waitFor();
  await form.locator("[name=formulaChecked]").check();
  await form.locator("button:not([type=button])").click();
  await settled(page);
  await page.locator("#entry-dialog[open]").waitFor({ state: "detached" }).catch(() => {});
  assert.deepEqual(await shown(), []);

  // A row left out on purpose keeps its reason.
  await page.locator("[name=importSheet]").selectOption("Notizen");
  await settled(page);
  form = await openRowDialog("importSkip");
  await choose(form, "Notizen!C2");
  await form.locator("[name=reason]").fill("Private note, no cash movement");
  await form.locator("button:not([type=button])").click();
  await settled(page);
  await page.locator("[name=importStatus]").selectOption("skipped");
  await settled(page);
  assert.match(await page.locator("#importBulk").innerText(), /Skipped deliberately: Private note, no cash movement/);

  await page.locator("[name=importSheet]").selectOption("Buchungen Mai");
  await page.locator("[name=importStatus]").selectOption("review");
  await settled(page);
  assert.deepEqual(await shown(), ["Buchungen Mai!C2", "Buchungen Mai!C6", "Buchungen Mai!D7", "Buchungen Mai!C8"]);
  // A formula stored without its text needs checking and is recorded by hand.
  await page.locator("[name=importStatus]").selectOption("check");
  await settled(page);
  assert.deepEqual(await shown(), ["Buchungen Mai!C10"]);
  assert.match(await page.locator("#importBulk").innerText(), /Formula text unavailable · record the booking by hand/);

  // Counts and balances are no booking and offer no tick.
  await page.locator("[name=importSheet]").selectOption("");
  await page.locator("[name=importStatus]").selectOption("none");
  await settled(page);
  assert.deepEqual((await shown()).sort(),
    ["Buchungen Mai!C11", "Buchungen Mai!C3", "Buchungen Mai!C4", "Buchungen Mai!C5", "Buchungen Mai!C9", "Kassabuch!C5", "Zählung!B2", "Zählung!C2"]);
  assert.equal(await page.locator('#importBulk [name="pick"]').count(), 0);

  // Reviewing the same file again shows what was imported and skipped.
  await review();
  assert.match(await page.locator("article").innerText(), /3 imported · 1 skipped · 8 no booking/);

  const entries = (await call("online?event=" + ledger.ID, {})).entries;
  const imports = entries.filter((r) => r.ID.startsWith("import:")).map((r) => [r.Kind, r.Data.Amount, r.Data.Fields.cell]).sort();
  assert.deepEqual(imports, [["expense", 400, "D3"], ["income", 1250, "C2"], ["income", 750, "C4"]]);
  const skip = entries.find((r) => r.Kind === "source-question" && r.ID.startsWith("skip:"));
  assert.equal(skip?.Data.Status, "Resolved");
  assert.equal(skip?.Data.Note, "Private note, no cash movement");
  assert.deepEqual(errors, []);
  console.log("PASS import review: cashbook sheet first, no booking for totals and counts, bulk import, checked formula, deliberate skip");
} finally {
  await browser.close();
}
