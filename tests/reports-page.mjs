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
const fuel = op("expense", "-03-01", "Practice fuel " + tag, 4200), rope = op("expense", "-04-01", "Practice rope " + tag, 1500), receipt = Buffer.from("%PDF-1.4\n%invented receipt " + tag + "\n");
await call("online?event=" + first.ledger.ID, { Ops: [op("opening", "-01-01", "Opening balance", 500000), op("donation", "-02-01", "Spende Anna Beispiel", 5000), fuel, rope] });
await call("online?event=" + first.ledger.ID, { Ops: [op("attachment", "-03-01", "fuel.pdf", 0, { Method: "", Filename: "fuel.pdf", Reference: fuel.Target, File: receipt.toString("base64") })] });
const fete = await call("events", { Year: second.ID, Name: "Report fete " + tag, Starts: y + 1 + "-06-01", Ends: y + 1 + "-06-02" }), rained = await call("events", { Year: second.ID, Name: "Rained off " + tag, Starts: y + 1 + "-07-01", Ends: y + 1 + "-07-02" });
// The fete has more receipts than are read at once; the other event never took place.
const later = (Kind, day, Label, Amount, more) => { const made = op(Kind, day, Label, Amount, more); return { ...made, Data: { ...made.Data, Date: y + 1 + day } }; }, bread = later("expense", "-06-01", "Bread " + tag, 900);
await call("online?event=" + fete.ID, { Ops: [bread] });
const pages = Array.from({ length: 6 }, (_, i) => Buffer.from("%PDF-1.4\n%page " + (i + 1) + " of " + tag + "\n"));
for (const [i, page] of pages.entries()) await call("online?event=" + fete.ID, { Ops: [later("attachment", "-06-01", "bread.pdf", 0, { Method: "", Filename: "bread " + (i + 1) + ".pdf", Reference: bread.Target, File: page.toString("base64") })] });
const reader = "reader-" + tag, auditor = "auditor-" + tag, password = randomUUID();
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: first.ledger.ID });
await createUser(admin, { Name: auditor, Password: password, Role: "Audit", Event: second.ledger.ID });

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
const accessible = async (page, part, where) => {
  const found = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(found.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], where);
};
// The review package of the year shown, from its row to the file.
async function openPackage(page) {
  await page.getByRole("button", { name: "Review package for the whole year" }).click();
  await page.locator("dialog[open]").getByText("One file for the cash auditors, with a page of contents.").waitFor();
  await settled(page);
}
async function downloaded(page, name) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("[data-package]").click()]);
  assert.equal(file.suggestedFilename(), "Review package " + name + ".zip");
  await page.locator("#confirmation").getByText("The review package is saved.").waitFor();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  const held = await JSZip.loadAsync(await readFile(await file.path())), names = Object.keys(held.files);
  return { names, file: (folder, end) => held.file(names.find((one) => one.startsWith(folder) && one.endsWith(end))).async("nodebuffer") };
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
    assert.deepEqual(await page.locator(".report-cards .task strong").allInnerTexts(), ["For the general assembly", "For the cash auditors", "Review package for the whole year", "Donation report to the tax office", "Yearly report as an Excel file", "Balance at the end of the year"]);
    const last = new Date(Date.UTC(y + 1, 2, 0)).getUTCDate();
    await page.getByText("Donations of " + y + ", by " + last + " February " + (y + 1), { exact: true }).waitFor();
    assert.equal(await page.locator(".preset[aria-pressed=true]").getAttribute("data-year"), first.ID);
    const look = await page.evaluate(() => {
      const cards = [...document.querySelectorAll(".report-cards > section")].map((n) => n.getBoundingClientRect());
      return { beside: Math.abs(cards[0].top - cards[1].top) < 2, rows: Math.min(...[...document.querySelectorAll(".report-cards .task")].map((n) => n.getBoundingClientRect().height)), fits: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.ok(look.fits && look.beside === !phone && look.rows >= 44, where + ": " + JSON.stringify(look));
    await accessible(page, "article", where);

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
    // The review package of a year without an event holds its cashbook. The expense without a receipt is named before, and
    // opens from there.
    await page.getByText("The cashbook with all receipts", { exact: true }).waitFor();
    await openPackage(page);
    assert.deepEqual([await dialog.getByRole("checkbox").count(), await dialog.getByText("3 bookings").count(), await dialog.getByText("1 receipt", { exact: true }).count()], [0, 1, 1], where);
    await dialog.getByText("1 expense has no receipt.").click();
    await dialog.getByRole("button", { name: rope.Data.Label }).click();
    await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
    await dialog.getByText(rope.Data.Label).first().waitFor();
    await settled(page);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await openPage(page, "Reports");
    await heading(page);
    await settled(page);
    await openPackage(page);
    const alone = await downloaded(page, y);
    assert.ok(["Contents.pdf", "01 General cashbook/Kassenbuch.csv", "01 General cashbook/Prüfbericht.pdf", "01 General cashbook/Belegverzeichnis.pdf"].every((name) => alone.names.includes(name)), alone.names.join());
    assert.deepEqual(await alone.file("01 General cashbook/", "fuel.pdf"), receipt);

    // Another year's reports are on the same page; the year after has an event.
    await toYear(page, second);
    await page.getByText("The cashbook and every event, with all receipts").waitFor();
    assert.deepEqual(await shown(page), ["Berichte", second.ID, second.ledger.ID]);
    assert.equal(await page.locator(".preset[aria-pressed=true]").getAttribute("data-year"), second.ID);
    // Each event is in the package too, unless nothing was booked there.
    await settled(page);
    await openPackage(page);
    const tick = (name) => dialog.getByRole("checkbox", { name }), start = dialog.locator("[data-package]");
    assert.deepEqual([await tick("General cashbook").isChecked(), await tick(fete.Name).isChecked(), await tick(rained.Name).isChecked(), await start.innerText()], [true, true, false, "Download everything"], where);
    await dialog.getByText("Nothing booked").waitFor();
    await accessible(page, "#entry-dialog", where);
    await tick("General cashbook").uncheck();
    assert.equal(await start.innerText(), "Download selection");
    await tick(fete.Name).uncheck();
    assert.equal(await start.isDisabled(), true);
    await tick("General cashbook").check();
    await tick(fete.Name).check();
    const both = await downloaded(page, y + 1);
    assert.deepEqual([...new Set(both.names.filter((name) => name.includes("/")).map((name) => name.split("/")[0]))], ["01 General cashbook", "02 " + fete.Name]);
    for (const [i, one] of pages.entries()) assert.deepEqual(await both.file("02 " + fete.Name + "/", "bread " + (i + 1) + ".pdf"), one);
    // A receipt changed meanwhile ends it with a word on what to do. Closing the dialog ends it without a file.
    await openPackage(page);
    let asked = 0, offered = 0, letThrough;
    const held = new Promise((done) => (letThrough = done)), slowly = async (route) => { asked++; await held; await route.continue(); }, offer = () => offered++;
    page.on("download", offer);
    await page.route("**/api/attachment?*", (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "This supporting file is unavailable." }), { times: 1 });
    await start.click();
    await dialog.getByText("A receipt was changed in the meantime. Start the download again.").waitFor();
    assert.deepEqual([await start.isEnabled(), await dialog.locator("progress").isVisible(), offered], [true, false, 0]);
    await page.route("**/api/attachment?*", slowly);
    await start.click();
    await dialog.getByText("Being collected: " + fete.Name).waitFor();
    await dialog.locator("progress").waitFor();
    while (!asked) await page.waitForTimeout(50);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await settled(page);
    letThrough();
    await page.waitForTimeout(1000);
    assert.deepEqual([asked <= 4, offered, await page.locator("#notice").innerText()], [true, 0, ""], where + ", files asked for: " + asked);
    await page.unroute("**/api/attachment?*", slowly);
    page.off("download", offer);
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
    await two.page.getByText("The cashbook and every event, with all receipts").waitFor();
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

  // An auditor takes the whole year along, its events too.
  const audits = await opened(auditor, password, at("Berichte", second), { viewport: { width: 1280, height: 900 } });
  await heading(audits.page);
  await settled(audits.page);
  await openPackage(audits.page);
  const taken = await downloaded(audits.page, y + 1);
  assert.deepEqual(await taken.file("02 " + fete.Name + "/", "bread 6.pdf"), pages[5]);
  await audits.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS all reports of a fiscal year on one page of the menu: each row opens its report, the years lead to the same page, the donations to the year to be reported, the closing page there, and one file holds the cashbook and every event with all receipts, on a computer and a phone; a reading account has no such page");
} finally {
  await browser.close();
}
