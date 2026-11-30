import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
// Unlike the other suites this one starts without a stored language.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { admin, onlineClient } from "./local-api.mjs";

// German is the default, the language control switches in place, and the choice is kept.
const first = "2831-04-06",
  second = "2831-04-07";
const call = await onlineClient();
const year = await call("years", { Name: "Language exercise", Starts: first, Ends: second });
const ledger = (await call("events")).find((e) => e.Year === year.ID && e.General);
assert.ok(ledger, "The fiscal year needs its general cashbook.");
let seq = 0;
const rec = (Kind, Label, Data = {}) => ({
  ID: randomUUID(),
  Seq: ++seq,
  Target: randomUUID(),
  Base: 0,
  Kind,
  Data: { Date: first, Label, ...Data },
});
// These descriptions read like interface wording and must stay the user's own words.
const ownWords = ["Version 7", "Save"];
await call("online?event=" + ledger.ID, {
  Ops: [
    rec("opening", "Opening balance", { Amount: 10000 }),
    rec("income", ownWords[0], { Date: second, Amount: 5000, Method: "Bar", Category: "Fest" }),
    rec("expense", ownWords[1], { Amount: 1250, Method: "Überweisung", Category: "Einkauf" }),
  ],
});

const base = process.env.BONFIRE_URL;
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const language = () => page.evaluate(() => [document.documentElement.lang, localStorage.getItem("bonfire-language")]);
  const control = page.locator("#language-mode");

  // A first visit opens in German and stores nothing until the person chooses.
  await page.goto(base);
  await page.getByRole("button", { name: "Anmelden", exact: true }).waitFor();
  assert.deepEqual(await language(), ["de", null]);
  assert.equal(await page.title(), "BONFIRE · Feuerwehrfinanzen");
  assert.equal(await page.getByLabel("Passwort", { exact: true }).count(), 1);
  assert.equal((await control.innerText()).trim(), "EN");
  assert.equal(await control.getAttribute("aria-label"), "EN – switch to English");

  // The control rewrites the page in place and names the language it leads to.
  const form = await page.locator("#login").elementHandle();
  await control.click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.deepEqual(await language(), ["en", "en"]);
  assert.equal(await page.title(), "BONFIRE · Fire Brigade Finance");
  assert.equal((await control.innerText()).trim(), "DE");
  assert.equal(await control.getAttribute("aria-label"), "DE – auf Deutsch umstellen");
  assert.ok(await form.evaluate((node) => node.isConnected), "Switching the language must not rebuild the form.");
  await page.reload();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.deepEqual(await language(), ["en", "en"]);
  await control.click();
  await page.getByRole("button", { name: "Anmelden", exact: true }).waitFor();
  assert.deepEqual(await language(), ["de", "de"]);

  const login = await context.request.post(base + "/api/login", { headers: { Authorization: admin } });
  assert.equal(login.status(), 200);
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.goto(base);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
  await settled();
  const cashbook = page.locator('nav [data-page="Journal"]');
  assert.equal((await cashbook.innerText()).trim(), "Kassenbuch");
  await cashbook.click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();

  // Interface wording is German; stored values such as the payment method follow it.
  const table = page.locator(".journal");
  assert.deepEqual(
    (await table.locator("thead th").allInnerTexts()).map((text) => text.trim()).filter(Boolean),
    ["Datum", "Vorgang", "Bezeichnung", "Zahlweg", "Eingang", "Ausgang"],
  );
  assert.equal(await page.getByLabel("Nach Bezeichnung oder Kategorie suchen").count(), 1);
  const row = (label) => table.locator("tbody tr").filter({ has: page.getByRole("button", { name: label, exact: true }) });
  assert.match(await row(ownWords[0]).innerText(), /Einnahmen[\s\S]*Bar/);
  assert.match(await row(ownWords[1]).innerText(), /Ausgabe[\s\S]*Überweisung/);
  assert.equal(await table.getByText("Speichern", { exact: true }).count(), 0, "A description was translated.");
  assert.equal(await table.getByText("Fassung 7", { exact: true }).count(), 0, "A description was translated.");
  assert.match(await table.locator("tfoot").innerText(), /Summen der 2 angezeigten Einträge/);
  await page.getByRole("button", { name: "Buchung erfassen", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Buchung erfassen", exact: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Speichern", exact: true }).count(), 1);
  assert.ok((await dialog.locator("[name=type] option").allInnerTexts()).includes("Ausgabe"));
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();

  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(
    report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
    [],
    "German cashbook",
  );

  // English is one click away and needs no reload; German wording takes no extra width on a phone.
  await control.click();
  await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
  assert.match(await row(ownWords[0]).innerText(), /Income[\s\S]*Cash/);
  assert.match(await table.locator("tfoot").innerText(), /Totals of the 2 entries shown/);
  await control.click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Navigation umschalten", exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "German cashbook at phone width");
  for (const [key, title] of [
    ["Übersicht", "Finanzübersicht"],
    ["Perioden", "Abschluss"],
  ]) {
    await page.locator("#menu-toggle").click();
    await page.locator('nav [data-page="' + key + '"]').click();
    await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
    await settled();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), title + " at phone width");
  }

  assert.deepEqual(errors, []);
  console.log("PASS German by default, language switch in place, stored choice and untouched descriptions");
} finally {
  await browser.close();
}
