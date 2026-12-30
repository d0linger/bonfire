// All sheets of an event in one PDF: what is ticked, how many pages it has,
// the preview with every page, and the file that is saved.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PDFDocument } from "pdf-lib";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 8500, 8900), day = y + "-06-19";
const year = await call("years", { Name: "Folder " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const fair = await call("events", { Name: "Fair: day & night", Year: year.ID, Starts: day, Ends: y + "-06-20" });
const bare = await call("events", { Name: "Bare", Year: year.ID, Starts: day, Ends: day });
const at = "online?event=" + fair.ID;
const op = (Kind, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: day, ...Data } });
// Fourteen wallets, as many as a festival of the brigade has.
const wallets = Array.from({ length: 14 }, (_, i) => op("wallet", { Label: "Till " + (i + 1) }));
await call(at, { Ops: [...wallets, op("price", { Label: "Juice", Category: "Getränk", Unit: "0,5 l", Amount: 250, Status: "Freigegeben" })] });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1180, 900, false], [375, 812, true]].map(async ([width, height, touch]) => {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch }), errors = [];
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    // Each time a PDF is opened, a worker starts.
    await context.addInitScript(() => {
      const Own = window.Worker;
      window.openedFiles = 0;
      window.Worker = class extends Own {
        constructor(...all) {
          super(...all);
          window.openedFiles++;
        }
      };
    });
    const page = await context.newPage(), form = page.locator("#documents"), status = page.locator("#proof-status");
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    // Loaded anew: with the address alone changed the form of the event before
    // would still be there.
    const open = async (event) => {
      await page.goto("about:blank");
      await page.goto(base + "/#Dokumente/" + year.ID + "/" + event.ID);
      await form.waitFor();
    };
    const choose = () => form.locator('.doc-tile:has([value="folder"])').click();
    const tick = (name) => form.getByRole("checkbox", { name });
    const shown = (n, of) => status.getByText("Event folder · A4 · Page " + n + " of " + of, { exact: true }).waitFor();
    const save = form.locator('#doc-actions [data-act="docDownload"]');
    const small = page.locator(".pdf-strip button");

    await open(fair);
    // From the choice to the page that can be read, within the time agreed.
    const before = Date.now();
    await choose();
    await shown(1, 18);
    assert.ok(Date.now() - before < 5000, "the folder took " + (Date.now() - before) + " ms");
    assert.deepEqual(await form.locator(".doc-sheets label").allInnerTexts().then((all) => all.map((text) => text.replace(/\s*\n\s*/g, " "))), [
      "Issue list with signatures 1 page", "Count sheet per wallet, with name and change float 14 pages",
      "Price list 1 page", "Income and expenses to fill in, should the network fail 2 pages",
    ]);
    assert.deepEqual(await save.allTextContents(), ["Download PDF (18 pages)"]);
    // Every page is there small, and the one pressed is shown large with its words.
    await page.waitForFunction(() => document.querySelectorAll(".pdf-strip canvas").length === 18);
    assert.deepEqual(await small.allTextContents(), Array.from({ length: 18 }, (_, i) => "Page " + (i + 1)));
    await small.nth(3).click();
    await shown(4, 18);
    await page.locator(".pdf-large").getByText("Cash count sheet Till 3", { exact: true }).waitFor({ state: "attached" });
    const current = () => small.evaluateAll((all) => all.flatMap((b, i) => (b.getAttribute("aria-current") === "page" ? i + 1 : [])));
    assert.deepEqual(await current(), [4]);
    assert.ok(await page.locator(".pdf-large canvas").evaluate((c) => c.getBoundingClientRect().width > 200 && c.width >= c.getBoundingClientRect().width));
    // Of several pages pressed at once only the last is drawn to its end, all from one opened file.
    const opened = await small.evaluateAll((all) => {
      const before = window.openedFiles;
      for (const n of [5, 9, 15]) all[n].click();
      return before;
    });
    await shown(16, 18);
    await page.locator(".pdf-large").getByText("Price list", { exact: true }).waitFor({ state: "attached" });
    assert.deepEqual([await page.evaluate(() => window.openedFiles) - opened, await current(), await page.locator(".pdf-large canvas").count()], [1, [16], 1]);
    // Without a network for a moment the page says so in its place, and the next press shows it.
    await page.route("**/pdf-worker.js", (route) => route.abort());
    await small.nth(1).click();
    await page.locator(".pdf-large").getByText("This page cannot be shown here. The downloaded file has it.", { exact: true }).waitFor();
    assert.deepEqual([await current(), await page.locator(".pdf-large canvas").count()], [[2], 0]);
    await page.unroute("**/pdf-worker.js");
    await small.nth(1).click();
    await page.locator(".pdf-large").getByText("Cash count sheet Till 1", { exact: true }).waitFor({ state: "attached" });
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " px");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than the screen");

    // The preview, the numbers and the file follow the ticks.
    await tick(/^Count sheet/).uncheck();
    await shown(1, 4);
    assert.equal(await save.textContent(), "Download PDF (4 pages)");
    assert.match(await form.locator(".doc-sheets").innerText(), /14 pages/);
    const waiting = page.waitForEvent("download");
    await save.click();
    const file = await waiting, saved = await PDFDocument.load(await readFile(await file.path()));
    assert.match(file.suggestedFilename(), /^Event-folder_Fair-day-&-night_\d{4}-\d\d-\d\d\.pdf$/);
    assert.equal(saved.getPageCount(), 4);
    // Another document in between leaves the ticks as they were.
    await form.locator('.doc-tile:has([value="count"])').click();
    await choose();
    await shown(1, 4);
    assert.equal(await tick(/^Count sheet/).isChecked(), false);
    for (const name of [/^Issue list/, /^Price list/, /^Income and expenses/]) await tick(name).uncheck();
    await page.locator("#proof-note").getByText("Choose at least one sheet.").waitFor();
    assert.ok(await save.isDisabled());
    assert.equal(await small.count(), 0);
    await tick(/^Price list/).check();
    await shown(1, 1);
    assert.equal(await save.textContent(), "Download PDF (1 page)");

    // An event without wallets and prices still has its lines to fill in.
    await open(bare);
    await choose();
    await shown(1, 2);
    assert.deepEqual(await form.locator(".doc-sheets label").evaluateAll((all) => all.map((l) => [l.querySelector("input").disabled, l.querySelector("input").checked, l.querySelector("small").textContent])), [
      [true, false, "No wallets yet"], [true, false, "No wallets yet"], [true, false, "No approved prices yet"], [false, true, "2 pages"],
    ]);
    // The general cashbook has no event to print for.
    await open(ledger);
    assert.equal(await form.locator('[value="folder"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  }));
} finally {
  await browser.close();
}
console.log("The event folder's sheets, preview and file hold at the desk and on a phone.");
