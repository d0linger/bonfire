// Receipt slips with their receipts printed below them: a photo upright and
// whole, a clear picture on white, an invoice page after page also below its
// payment, a long till receipt in columns, and a note for a file that cannot
// be shown. Drawing them goes on behind the tab that waits for the PDF, and
// ends with that tab or the dialog. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { PDFDocument, PDFName, PDFRawStream, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { bookingLine, listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { lockedPdf, typedPdf } from "./receipt-samples.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 2400, 2700);
const year = await call("years", { Name: "Slips with receipts " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
let days = 0;
const op = (Kind, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: y + "-04-" + String(++days).padStart(2, "0"), ...Data } });
const spent = (Label, Amount) => op("expense", { Label, Amount, Method: "Bar" });
const fuel = spent("Fuel", 9640), order = spent("Radio", 12980), stamps = spent("Stamps", 1250), shop = spent("Groceries", 31892), scan = spent("Old scan", 4200);
const bill = op("bill", { Label: "Drinks", Amount: 18450 }), paid = op("expense", { Label: "Drinks paid", Amount: 18450, Method: "Überweisung", Fields: { bill: bill.Target } });
for (const one of [fuel, order, stamps, shop, scan, bill, paid]) await call(route, { Ops: [one] });

// As a phone keeps a photo taken upright: lying on its side, with a note how
// it was held. Its upper half is red.
const upright = await sharp(Buffer.from('<svg width="3024" height="4032"><path fill="#1f3fbf" d="M0 0h3024v4032H0z"/><path fill="#c11" d="M0 0h3024v2016H0z"/></svg>')).png().toBuffer();
const photo = await sharp(await sharp(upright).rotate(270).png().toBuffer()).withMetadata({ orientation: 6 }).jpeg({ quality: 90 }).toBuffer();
// Black on nothing at all, far inside its edges.
const clear = await sharp(Buffer.from('<svg width="900" height="700"><path d="M300 200h300v120H300z"/></svg>')).png().toBuffer();
// A till receipt of 40 cm, with a line every 4 mm.
const till = await PDFDocument.create(), roll = till.addPage([227, 1134]), font = await till.embedFont(StandardFonts.Courier);
for (let i = 0; i < 95; i++) roll.drawText("Item " + String(i + 1).padStart(2, "0") + "             1,00", { x: 14, y: 1110 - i * 11.5, size: 9, font });
const attached = (booking, Filename, File) => op("attachment", { Label: Filename, Filename, Reference: booking.Target, File: Buffer.from(File).toString("base64") });
for (const one of [
  attached(fuel, "fuel.jpg", photo), attached(order, "order.png", clear), attached(shop, "groceries.pdf", await till.save()),
  attached(scan, "locked.pdf", await lockedPdf()), attached(bill, "drinks.pdf", await typedPdf(["First page", "Second page", "Third page"])),
]) await call(route, { Ops: [one] });

// Each half of the sheets with the text that names it, and the pictures in the file.
async function sheets(bytes) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 }), read = await task.promise, halves = [];
  for (let n = 1; n <= read.numPages; n++) {
    const items = (await (await read.getPage(n)).getTextContent()).items.filter((item) => item.str.trim());
    for (const upper of [true, false]) {
      const texts = items.filter((item) => item.transform[5] > 420.9 === upper).map((item) => item.str.trim());
      halves.push(texts.find((text) => /^Receipt \d/.test(text)) || texts.find((text) => [fuel, order, stamps, shop, scan, paid].some((one) => one.Data.Label === text)) || "");
    }
  }
  await task.destroy();
  return halves;
}
async function pictures(bytes) {
  const found = [];
  for (const [, one] of (await PDFDocument.load(bytes)).context.enumerateIndirectObjects())
    if (one instanceof PDFRawStream && one.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")) {
      const { data, info } = await sharp(one.contents).raw().toBuffer({ resolveWithObject: true });
      const at = (x, y) => [...data.subarray((Math.floor(y * (info.height - 1)) * info.width + Math.floor(x * (info.width - 1))) * info.channels).subarray(0, 3)];
      found.push({ width: info.width, height: info.height, at });
    }
  return found;
}
const slipsNoted = async () => Object.keys((await call(route, {})).slips || {});

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), count = dialog.locator(".slip-count");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const idle = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const viewer = (shown) => page.evaluate((value) => Object.defineProperty(navigator, "pdfViewerEnabled", { value, configurable: true }), shown);
  const below = dialog.getByLabel("Print each receipt below its slip"), create = dialog.getByRole("button", { name: "Create PDF" });
  const slip = (one) => dialog.locator('[name="slip"][value="' + one.Target + '"]');
  const choose = async () => {
    await listAction(page, "printSlips");
    await count.waitFor();
  };
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  await page.locator(".list-actions").waitFor();
  await page.waitForLoadState("networkidle");
  await viewer(false);

  // A paperclip marks what has a receipt; one that pays an invoice has the invoice.
  await choose();
  for (const [one, marked] of [[fuel, 1], [order, 1], [stamps, 0], [shop, 1], [scan, 1], [paid, 1]])
    assert.equal(await slip(one).locator("xpath=..").getByTitle("With a document").count(), marked, one.Data.Label);
  assert.equal(await below.isChecked(), false);
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  assert.equal(await count.innerText(), "6 receipt slips on 3 pages");
  await below.check();
  assert.equal(await count.innerText(), "6 receipt slips, 5 of them with a receipt");
  await slip(stamps).uncheck();
  assert.equal(await count.innerText(), "5 receipt slips, each with its receipt");
  await slip(stamps).check();
  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => v.id), []);

  // While its receipts are fetched the dialog says how far it is, and leaving
  // it prints nothing.
  let let_go = null;
  const held = new Promise((done) => (let_go = done));
  await page.route("**/api/booking-evidence?**", async (asked) => {
    await held;
    await asked.continue();
  });
  await create.click();
  await dialog.getByText("Receipt 1 of 5", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  let_go();
  await idle();
  await page.unroute("**/api/booking-evidence?**");
  assert.deepEqual(await slipsNoted(), []);

  // A browser paints nothing of a window behind another tab. The choice from
  // before is still there.
  await choose();
  assert.equal(await below.isChecked(), true);
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    HTMLImageElement.prototype.decode = () => new Promise(() => {});
  });
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), create.click()]);
  const bytes = await readFile(await file.path());
  assert.equal(file.suggestedFilename(), "Receipt slips.pdf");
  assert.deepEqual(await sheets(bytes), [
    "Fuel", "Receipt 1", "Radio", "Receipt 2", "Stamps", "", "Groceries", "Receipt 4", "Old scan", "Receipt 5",
    "Drinks paid", "Receipt 7 · Page 1 of 3", "Receipt 7 · Page 2 of 3", "Receipt 7 · Page 3 of 3",
  ]);
  await page.getByText("1 receipt could not be printed. Its sheet has a note instead.").waitFor();
  assert.deepEqual((await slipsNoted()).sort(), [fuel, order, stamps, shop, scan, paid].map((one) => one.Target).sort());
  const drawn = await pictures(bytes);
  assert.equal(drawn.length, 6);
  // The photo: upright, whole, red above and blue below.
  const near = (colour, wanted) => colour.every((part, i) => Math.abs(part - wanted[i]) < 30);
  assert.ok(Math.abs(drawn[0].width / drawn[0].height - 0.75) < 0.01, "its shape");
  assert.ok(near(drawn[0].at(0.5, 0.02), [204, 17, 17]) && near(drawn[0].at(0.02, 0.45), [204, 17, 17]) && near(drawn[0].at(0.98, 0.98), [31, 63, 191]), "upright");
  assert.ok(drawn[0].height > 1000, "fine enough to read: " + drawn[0].height);
  // The clear picture: white around, and no more white than a little.
  assert.ok(near(drawn[1].at(0, 0), [255, 255, 255]) && near(drawn[1].at(0.5, 0.5), [0, 0, 0]), "white behind");
  assert.ok(drawn[1].width / drawn[1].height > 2.1, "without its margins: " + drawn[1].width + "x" + drawn[1].height);
  // 40 cm of till receipt, wider than high.
  assert.ok(drawn[2].width > drawn[2].height, "in columns: " + drawn[2].width + "x" + drawn[2].height);

  // The tab that waits says how far it is; closing it prints nothing more.
  await viewer(true);
  let letThrough;
  const waits = new Promise((done) => (letThrough = done));
  await page.route("**/api/booking-evidence?**", async (asked) => {
    await waits;
    await asked.continue().catch(() => {});
  });
  await choose();
  await slip(fuel).check();
  await slip(order).check();
  const sent = [];
  page.on("request", (request) => request.url().endsWith("/api/slips") && sent.push(request.url()));
  const [tab] = await Promise.all([context.waitForEvent("page"), create.click()]);
  await tab.getByText("Receipt 1 of 2").waitFor();
  await tab.close();
  letThrough();
  await dialog.getByText("The tab of the PDF was closed. No receipt slip was printed.").waitFor();
  assert.equal(await count.innerText(), "2 receipt slips, each with its receipt");
  assert.deepEqual(sent, []);
  await page.unroute("**/api/booking-evidence?**");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  // Where the part that reads a PDF cannot be loaded nothing is wrong with the receipt: no slip is printed without it.
  await viewer(false);
  await choose();
  await slip(paid).check();
  await page.route("**/pdf-worker.js", (route) => route.abort());
  await create.click();
  await dialog.getByText("Could not load the print preview.").waitFor();
  await page.unroute("**/pdf-worker.js");
  // Given up while a receipt of several pages is drawn, the rest of them is left.
  await page.evaluate(() => {
    const own = CanvasRenderingContext2D.prototype.getImageData;
    window.drawnPages = 0;
    CanvasRenderingContext2D.prototype.getImageData = function (...box) {
      if (!window.drawnPages++) document.querySelector('#entry-dialog [data-act="cancel"]').click();
      return own.apply(this, box);
    };
  });
  await create.click();
  await page.waitForFunction(() => window.drawnPages && !document.querySelector("dialog[open]"));
  await idle();
  assert.equal(await page.evaluate(() => window.drawnPages), 1);
  assert.deepEqual(sent, []);

  // One booking's slip with its receipt from its details; one without a receipt has no such button.
  await viewer(false);
  await bookingLine(page, "Radio").click();
  const [single] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Print slip with receipt" }).click()]);
  assert.deepEqual(await sheets(await readFile(await single.path())), ["Radio", "Receipt 2"]);
  await idle();
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  await page.reload();
  await page.locator(".list-actions").waitFor();
  await bookingLine(page, "Stamps").click();
  await dialog.getByRole("button", { name: "Print receipt slip again" }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Print slip with receipt" }).count(), 0);
  await page.keyboard.press("Escape");
  // Where no entry on the list has a receipt there is nothing to choose.
  const list = async (text) => {
    await page.locator("#filter [name=filter]").fill(text);
    await page.waitForFunction((label) => {
      const lines = [...document.querySelectorAll("article [data-booking-detail]")];
      return lines.length === 1 && lines[0].closest("tr").textContent.includes(label);
    }, text);
  };
  await list("Stamps");
  await choose();
  assert.equal(await below.count(), 0);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  // Such a list leaves the choice of another one as it was.
  await list("Radio");
  await choose();
  await below.check();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await list("Stamps");
  await choose();
  await dialog.getByRole("checkbox").first().click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await list("Radio");
  await choose();
  assert.equal(await below.isChecked(), true);
  assert.deepEqual(errors, []);
  console.log("PASS receipt slips with their receipts: photo, picture, invoice, till receipt, a file that cannot be shown, giving up");
} finally {
  await browser.close();
}
