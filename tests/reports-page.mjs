// All reports of a fiscal year stand on one page of the menu, on a computer and
// on a phone. Each row opens its report, the years above lead to the same page
// of another year, and the closing page leads there. Who may only read has no
// such page. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import JSZip from "jszip";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear, navEntry, openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient(), tag = randomUUID().slice(0, 8);
const numbers = await unusedYears(call, 8000, 8900, 2), years = [];
for (const y of numbers) {
  const year = await call("years", { Name: String(y), Starts: y + "-01-01", Ends: y + "-12-31" });
  years.push({ ...year, ledger: (await call("events?year=" + year.ID)).find((e) => e.General) });
}
const [first, second] = years, [y] = numbers;
const op = (Kind, day, Label, Amount, more = {}) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: y + day, Label, Amount, Method: "Überweisung", ...more } });
const fuel = op("expense", "-03-01", "Practice fuel " + tag, 4200), receipt = Buffer.from("%PDF-1.4\n%invented receipt " + tag + "\n");
await call("online?event=" + first.ledger.ID, { Ops: [op("opening", "-01-01", "Opening balance", 500000), op("donation", "-02-01", "Spende Anna Beispiel", 5000), fuel] });
await call("online?event=" + first.ledger.ID, { Ops: [op("attachment", "-03-01", "fuel.pdf", 0, { Method: "", Filename: "fuel.pdf", Reference: fuel.Target, File: receipt.toString("base64") })] });
const fete = await call("events", { Year: second.ID, Name: "Report fete " + tag, Starts: y + 1 + "-06-01", Ends: y + 1 + "-06-02" });
const reader = "reader-" + tag, password = randomUUID();
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: first.ledger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
const at = (name, { ID, ledger }, space = ledger.ID) => origin + "/#" + [name, ID, space].map(encodeURIComponent).join("/");
async function opened(user, pass, address, options) {
  const context = await browser.newContext(options), page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(address);
  await page.locator("#login [name=user]").fill(user);
  await page.locator("#login [name=pass]").fill(pass);
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  return { page, context };
}
const shown = (page) => page.evaluate(() => location.hash.slice(1).split("/").map(decodeURIComponent));
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
const heading = (page, name = "Reports") => page.locator("article h1", { hasText: name }).waitFor();
// The years above the reports are the latest few; any other is chosen in the menu.
const chip = (page, year) => page.locator('.preset[data-year="' + year.ID + '"]');
async function toYear(page, year) {
  if (await chip(page, year).count()) return chip(page, year).click();
  await openSidebar(page);
  await chooseFiscalYear(page, year.ID);
  await openPage(page, "Reports");
}
try {
  for (const phone of [false, true]) {
    const where = phone ? "on a phone" : "on a computer";
    const { page, context } = await opened("leitung", testPassword(), at("Übersicht", first), phone ? { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
    const dialog = page.locator("dialog[open]");
    await heading(page, "Overview");
    await openPage(page, "Reports");
    await heading(page);
    assert.deepEqual(await shown(page), ["Berichte", first.ID, first.ledger.ID]);
    // Six reports in two groups, the shown year marked; the donations are due by the end of the next February.
    assert.deepEqual(await page.locator(".report-cards h2").allInnerTexts(), ["To present", "For you"]);
    assert.deepEqual(await page.locator(".report-cards .task strong").allInnerTexts(), ["For the general assembly", "For the cash auditors", "Review package with all receipts", "Donation report to the tax office", "Yearly report as an Excel file", "Balance at the end of the year"]);
    const last = new Date(Date.UTC(y + 1, 2, 0)).getUTCDate();
    await page.getByText("Donations of " + y + ", by " + last + " February " + (y + 1), { exact: true }).waitFor();
    assert.equal(await page.locator(".preset[aria-pressed=true]").getAttribute("data-year"), first.ID);
    const look = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".report-cards > section")].map((n) => n.getBoundingClientRect());
      return { beside: Math.abs(cards[0].top - cards[1].top) < 2, rows: Math.min(...[...document.querySelectorAll(".report-cards .task")].map((n) => n.getBoundingClientRect().height)), fits: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.ok(look.fits && look.beside === !phone && look.rows >= 44, where + ": " + JSON.stringify(look));
    const found = await new AxeBuilder({ page }).include("article").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(found.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], where);

    // Each row opens its report; closed again, the page is the same and the row has the focus.
    for (const [selector, title] of [["[data-assembly-report]", "Report for the general assembly"], ['[data-cash-report="audit"]', "Report for the cash audit"], ['[data-cash-report="yearly"]', "Yearly report as an Excel file"], ['[data-cash-report="status"]', "Status report"]]) {
      await page.locator(selector).click();
      await dialog.getByRole("heading", { name: title }).waitFor();
      if (selector.includes("audit")) await dialog.getByText("What the auditors found is recorded on the page Closing, under Cash audit.").waitFor();
      await settled(page);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await page.evaluate((s) => document.activeElement === document.querySelector(s), selector), title + " " + where);
    }
    // The review package holds the whole cashbook with its receipts.
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Review package with all receipts" }).click()]);
    assert.equal(file.suggestedFilename(), "Review-package.zip");
    const held = await JSZip.loadAsync(await readFile(await file.path())), names = Object.keys(held.files), kept = names.find((name) => name.endsWith("fuel.pdf"));
    assert.ok(["Kassenbuch.csv", "Prüfbericht.pdf", "Belegverzeichnis.pdf"].every((name) => names.includes(name)) && kept, names.join());
    assert.deepEqual(await held.file(kept).async("nodebuffer"), receipt);
    await settled(page);

    // Another year's reports are on the same page; the year after has an event, which has a package of its own.
    await toYear(page, second);
    await page.getByText("One file to hand over; each event has one of its own").waitFor();
    assert.deepEqual(await shown(page), ["Berichte", second.ID, second.ledger.ID]);
    assert.equal(await page.locator(".preset[aria-pressed=true]").getAttribute("data-year"), second.ID);
    // Back leads to the year before, and a reload opens this page again.
    await page.goto(at("Berichte", first));
    await heading(page);
    await page.reload();
    await heading(page);
    assert.deepEqual(await shown(page), ["Berichte", first.ID, first.ledger.ID]);

    // The donations open with the calendar year to be reported.
    await page.getByRole("button", { name: "Donation report to the tax office" }).click();
    await heading(page, "Donations");
    assert.equal(await page.locator("#donorLoad [name=period]").inputValue(), String(y));
    await settled(page);

    // From an event, the menu leads to the reports of its year; the closing page leads there as well.
    await page.goto(at("Veranstaltungen", second, fete.ID));
    await page.getByText(fete.Name).first().waitFor();
    await settled(page);
    await openPage(page, "Reports");
    await heading(page);
    assert.deepEqual(await shown(page), ["Berichte", second.ID, second.ledger.ID]);
    await openPage(page, "Closing");
    await page.getByRole("button", { name: "Open the reports" }).click();
    await heading(page);
    // The address of an event has no such page.
    await page.goto("about:blank");
    await page.goto(at("Berichte", second, fete.ID));
    await heading(page, "Closing");
    await context.close();
  }

  // A year with an older cashbook beside its own asks for one of them first, and the one chosen opens on the same page.
  const two = await opened("leitung", testPassword(), at("Berichte", first), { viewport: { width: 1280, height: 900 } }), older = { ...second.ledger, ID: randomUUID(), Name: "Older cashbook" };
  await heading(two.page);
  await two.page.route((url) => url.pathname === "/api/events" && !url.search, async (route) => route.fulfill({ json: [...await (await route.fetch()).json(), older] }));
  await two.page.reload();
  await heading(two.page);
  const anew = () => two.page.goto("about:blank").then(() => two.page.goto(at("Berichte", second, "")));
  for (const go of [() => toYear(two.page, second), anew]) {
    await go();
    await two.page.getByText("Select a cashbook.").waitFor();
    await two.page.locator('article [data-space="' + second.ledger.ID + '"]').click();
    await two.page.getByText("One file to hand over; each event has one of its own").waitFor();
    assert.deepEqual(await shown(two.page), ["Berichte", second.ID, second.ledger.ID]);
    await settled(two.page);
  }
  await two.context.close();

  // A reading account has no reports: no entry in the menu, and their address leads to the closing page.
  const reads = await opened(reader, password, at("Berichte", first), { viewport: { width: 1280, height: 900 } });
  await heading(reads.page, "Closing");
  assert.equal(await navEntry(reads.page.locator("nav"), "Reports").count(), 0);
  assert.equal(await reads.page.locator('[data-assembly-report], [data-cash-report], [data-page="Berichte"]').count(), 0);
  await reads.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS all reports of a fiscal year on one page of the menu: each row opens its report, the years lead to the same page, the donations to the year to be reported, the closing page there, on a computer and a phone; a reading account has no such page");
} finally {
  await browser.close();
}
