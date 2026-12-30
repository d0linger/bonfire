// Who checks the books reads each booking beside its receipts and marks it
// with one key. The marks and what is unclear stay with the account in the
// browser: the check asks the server for the files and changes nothing there.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { lockedPdf, typedPdf } from "./receipt-samples.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
// Years long past, since BONFIRE issues no document for a day to come.
const [y] = await unusedYears(call, 1600, 1690);
const year = await call("years", { Name: "Receipt check " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
let days = 0;
// Each entry a day later than the one before, so the list's order is known.
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: y + "-03-" + String(++days).padStart(2, "0"), ...Data } });
const attached = (Reference, Filename, File) => op("attachment", { Label: Filename, Filename, Reference, File: File.toString("base64") });
const photo = await sharp({ create: { width: 900, height: 1600, channels: 3, background: "#dddddd" } }).jpeg().toBuffer();
const invoice = op("bill", { Label: "Garage door", Amount: 26800 }), sponsor = op("sponsorship", { Label: "Banner", Amount: 30000, Fields: { claimType: "invoice" } });
const bags = op("expense", { Label: "Lifting bags checked", Amount: 8750, Method: "Bar", Fields: { issuer: "Test house" } });
const raffle = op("income", { Label: "Raffle", Amount: 5000, Method: "Bar" });
const door = op("expense", { Label: "Garage door paid", Amount: 26800, Method: "Überweisung", Fields: { bill: invoice.Target } });
const banner = op("payment", { Label: "Banner paid", Amount: 30000, Method: "Überweisung", Reference: sponsor.Target });
const pump = op("expense", { Label: "Pump oil", Amount: 1990, Method: "Bar" });
const brigade = op("organization", { Label: "Synthetic fire brigade", Address: "Practice lane 1\n1111 Practice town", Fields: { holder: "Synthetic fire brigade", bank: "Practice bank", IBAN: "AT611904300234573201", place: "Practice town", legal: "Synthetic tax note" } }, "organization");
const patron = op("contact", { Label: "Synthetic patron " + y, Address: "Sample road 5\n1111 Sample town" });
Object.assign(sponsor.Data, { Contact: patron.Target, Fields: { claimType: "invoice", service: "Banner at the fair", due: y + "-04-01" } });
for (const one of [brigade, patron, invoice, sponsor, bags, raffle, door, banner, pump]) await call(route, { Ops: [one] });
// The invoice the banner's payment settles was issued by BONFIRE.
const { nextNumber } = await call(route, {}), issued = y + "-03-02";
await call(route, { Ops: [{ ID: randomUUID(), Kind: "original", Target: "original:" + sponsor.Target, Base: 0, Data: { Label: "Issue original", Date: issued, Number: nextNumber, Reference: sponsor.Target, Fields: {}, Note: JSON.stringify({ profile: "invoice_transfer_a4", language: "en", date: issued }) } }] });
const slip = attached(bags.Target, "1 till slip.jpg", photo), report = attached(bags.Target, "2 report.pdf", await typedPdf(["Two bags", "No defects"]));
// One booking with more receipts than fit above the one on show.
const further = Array.from({ length: 12 }, (_, i) => attached(bags.Target, i + 3 + " photo of the damage.jpg", photo));
for (const one of [slip, report, ...further, attached(invoice.Target, "door.pdf", await typedPdf(["Garage door"])), attached(sponsor.Target, "contract.pdf", await typedPdf(["Banner agreed"])), attached(pump.Target, "locked.pdf", await lockedPdf())])
  await call(route, { Ops: [one] });
const reader = "Reader" + y, password = "Reads the receipts of " + y;
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const visit = async (width, height, touch, storageState) => {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"], storageState });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: basic(reader, password) } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), errors = [], sent = [], files = [], saved = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("download", (download) => saved.push(download));
  page.on("request", (request) => {
    const asked = new URL(request.url());
    if (request.method() !== "GET") sent.push(asked.pathname);
    if (asked.pathname === "/api/booking-evidence") files.push(asked.searchParams.get("file"));
  });
  const press = (name) => dialog.getByRole("button", { name, exact: true }), count = dialog.locator(".check-count"), title = dialog.locator(".check-booking strong");
  const open = async () => {
    await page.locator(".list-actions").waitFor();
    // The page itself has asked for all it needs.
    await page.waitForLoadState("networkidle");
    sent.length = 0;
    await listAction(page, "checkReceipts");
    await page.getByRole("dialog", { name: "Check receipts" }).waitFor();
    // The event of an earlier closing that arrives only now ends nothing.
    await page.locator("#entry-dialog").dispatchEvent("close");
  };
  const plain = async (what) => {
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector(".check-body").scrollWidth <= document.querySelector(".check-body").clientWidth), width + " " + what + " is wider than the screen");
  };
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  await open();
  return { context, page, dialog, errors, sent, files, saved, press, count, title, open, plain };
};
const drawn = (page, name) => page.locator('.receipt-check .pdf-page:not([aria-busy]) :is(canvas, img)').and(page.getByRole("img", { name })).waitFor();
try {
  // One after the other: the second visit corrects a booking again.
  for (const [width, height, touch] of [[1180, 820, false], [390, 844, true]]) {
    const at = await visit(width, height, touch), { context, page, dialog, errors, sent, files, saved, press, count, title, open, plain } = at;
    // The newest first, as on the list. A file that cannot be shown is offered, not saved unasked.
    assert.deepEqual([await count.textContent(), await title.textContent()], ["0 of 5 checked", "Pump oil"]);
    await dialog.getByText("This file cannot be shown here.").waitFor();
    assert.equal(saved.length, 0);
    assert.ok(await press("Previous booking").isDisabled());
    const main = dialog.locator('[data-check="done"]');
    assert.ok(await main.evaluate((b) => b === document.activeElement));
    await plain("a file that cannot be shown");
    const [kept] = await Promise.all([page.waitForEvent("download"), press("Download").click()]);
    assert.equal(kept.suggestedFilename(), "locked.pdf");
    // The keyboard goes on where the mouse was: one key marks and shows the next.
    await page.keyboard.press("Enter");
    assert.deepEqual([await count.textContent(), await title.textContent()], ["1 of 5 checked", "Banner paid"]);
    // A payment stands beside the papers of what it settles, also one that BONFIRE issued.
    await dialog.getByText("contract.pdf").waitFor();
    await drawn(page, "Page 1 of 1");
    const paper = dialog.locator('[data-file-turn="1"]');
    assert.ok((await paper.textContent()).endsWith(" · " + nextNumber), await paper.textContent());
    await paper.click();
    await drawn(page, "Page 1 of 1");
    const [invoiced] = await Promise.all([page.waitForEvent("download"), press("Download").click()]);
    assert.ok(invoiced.suggestedFilename().endsWith(".pdf") && !invoiced.suggestedFilename().includes("contract"), invoiced.suggestedFilename());
    // Held down, the key marks one booking.
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.deepEqual([await count.textContent(), await title.textContent()], ["2 of 5 checked", "Garage door paid"]);
    await dialog.getByText("door.pdf").waitFor();
    await drawn(page, "Page 1 of 1");
    await plain("a receipt");
    // What is unclear goes on the list; the keys belong to the text while it is typed.
    const query = dialog.getByRole("textbox", { name: "Query" });
    await query.click();
    await page.keyboard.type("Whose door?");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("No. 4711?");
    assert.deepEqual([await count.textContent(), await title.textContent()], ["2 of 5 checked · 1 query", "Garage door paid"]);
    // A double click is one: the next booking has not been looked at yet.
    await main.dblclick();
    assert.deepEqual([await count.textContent(), await title.textContent()], ["2 of 5 checked · 1 query", "Raffle"]);
    await dialog.getByText("No receipt is attached to this booking.").waitFor();
    // After a click beside every button the keys still work.
    await title.click();
    await page.keyboard.press("ArrowRight");
    assert.equal(await title.textContent(), "Lifting bags checked");
    // Several files are told apart by their names; the enlargement stays.
    await drawn(page, "Photo of the receipt");
    assert.equal(await dialog.locator(".check-facts").getByText("Test house").count(), 1);
    await press("Zoom in").click();
    await press(report.Data.Filename).click();
    await drawn(page, "Page 1 of 2");
    assert.deepEqual([await press(report.Data.Filename).getAttribute("aria-pressed"), await press(slip.Data.Filename).getAttribute("aria-pressed"), await press("Zoom out").isDisabled()], ["true", "false", false]);
    await press("Next page").click();
    await drawn(page, "Page 2 of 2");
    await plain("several files");
    // However many there are, the names scroll by themselves and leave the receipt its place.
    const last = press(further.at(-1).Data.Filename);
    await last.click();
    await drawn(page, "Photo of the receipt");
    assert.equal(await last.getAttribute("aria-pressed"), "true");
    for (const [w, h] of [[width, height], ...(touch ? [[375, 667], [320, 568]] : [[900, 530], [800, 480]])]) {
      await page.setViewportSize({ width: w, height: h });
      const [names, pressed, keys, below] = await page.evaluate((phone) => {
        const column = document.querySelector(".check-evidence");
        const seen = [".check-files > div", '.check-files [aria-pressed="true"]'].map((part) => document.querySelector(part).getBoundingClientRect());
        column.scrollTop = column.scrollHeight;
        const end = [".pdf-keys", phone ? ".check-facts" : ".check-keys"].map((part) => document.querySelector(part).getBoundingClientRect());
        column.scrollTop = 0;
        return [...seen, ...end].map(({ top, bottom }) => ({ top, bottom }));
      }, touch);
      assert.ok(names.bottom - names.top < 130 && (w !== width || (pressed.top >= names.top && pressed.top < names.bottom)), w + " the names: " + JSON.stringify([names, pressed]));
      assert.ok(keys.bottom <= below.top + 1, w + " the receipt's keys are out of reach: " + JSON.stringify([keys, below]));
    }
    await page.setViewportSize({ width, height });
    await plain("many files");
    await main.dblclick();
    // The end says what is left, and nothing was sent but the requests for the files.
    assert.deepEqual([await count.textContent(), await dialog.locator(".check-end h3").allTextContents()], ["3 of 5 checked · 1 query", ["1 booking is not checked yet", "Queries"]]);
    await dialog.getByText("Not part of the check, being neither income nor expense: 2 entries").waitFor();
    await plain("the end");
    await press("Copy queries").click();
    await dialog.getByText("1 query copied").waitFor();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\u00a0", " "), "No. 5 · 05/03/" + y + " · Garage door paid · −€ 268,00: Whose door? No. 4711?");
    assert.deepEqual([sent, files.length, new Set(files).size, saved.length], [[], 6, 6, 2]);
    await press("Go to the first of them").click();
    assert.equal(await title.textContent(), "Raffle");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.act || document.activeElement.textContent), touch ? "More" : "checkReceipts");

    // The marks are there again, for this account alone, and only for what was looked at.
    const { entries } = await call(route, {});
    for (const [one, change] of [[pump, ({ Amount }) => ({ Amount: Amount + 100, Note: "Read wrongly" })], [door, () => ({ Note: "The one at the back " + width })]]) {
      const { Revision, Data } = entries.find((r) => r.ID === one.Target);
      await call(route, { Ops: [{ ...one, ID: randomUUID(), Base: Revision, Data: { ...Data, ...change(Data) } }] });
    }
    await page.reload();
    await open();
    assert.deepEqual([await count.textContent(), await title.textContent()], ["2 of 5 checked · 1 query", "Pump oil"]);
    await dialog.getByText("Changed since you checked it").waitFor();
    await main.click();
    // A query whose booking changed comes up again, with its text.
    await press("1 query").click();
    assert.deepEqual(await dialog.locator(".check-end h3").allTextContents(), ["2 bookings are not checked yet", "Queries"]);
    await press("Go to the first of them").click();
    assert.deepEqual([await title.textContent(), await query.inputValue()], ["Garage door paid", "Whose door?\nNo. 4711?"]);
    await dialog.getByText("Changed since your query").waitFor();
    await press("Note query and next").click();
    await press("1 query").click();
    assert.deepEqual(await dialog.locator(".check-end h3").allTextContents(), ["1 booking is not checked yet", "Queries"]);
    await context.request.post(base + "/api/login", { headers: { Authorization: admin } });
    await page.goto("about:blank");
    await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
    await open();
    assert.equal(await count.textContent(), "0 of 5 checked");
    await main.click();
    assert.equal(await count.textContent(), "1 of 5 checked");
    // One mark is taken back, or all of them.
    await press("Previous booking").click();
    await press("Take back").click();
    assert.deepEqual([await count.textContent(), await title.textContent()], ["0 of 5 checked", "Pump oil"]);
    for (let i = 0; i < 5; i++) await page.keyboard.press("Enter");
    assert.deepEqual(await dialog.locator(".check-end h3").allTextContents(), ["All bookings are checked"]);
    await press("Remove all marks").click();
    await page.getByRole("dialog", { name: "Remove all marks?" }).getByRole("button", { name: "Remove marks" }).click();
    await dialog.getByText("0 of 5 checked").waitFor();
    assert.equal(await title.textContent(), "Pump oil");
    // A mark the browser had no room for is kept with the next one.
    await page.evaluate(() => {
      const keep = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (!name.startsWith("bonfire-checked:")) return keep.call(this, name, value);
        Storage.prototype.setItem = keep;
        throw new DOMException("No room", "QuotaExceededError");
      };
    });
    await main.click();
    for (let i = 0; i < 4; i++) await press("Next booking").click();
    await dialog.getByText("This browser keeps no data for BONFIRE: the marks last until this window is closed.").waitFor();
    await press("Go to the first of them").click();
    assert.equal(await title.textContent(), "Banner paid");
    await main.click();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await open();
    assert.deepEqual([await count.textContent(), await title.textContent()], ["2 of 5 checked", "Garage door paid"]);
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS receipts checked beside their bookings: one key each, queries on one list, marks for one account in its browser, nothing written on the server");
