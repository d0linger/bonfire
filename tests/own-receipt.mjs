// A receipt that is gone for good. From the details of its booking BONFIRE makes a substitute receipt to print and sign, or
// keeps why none is needed. Either way the booking leaves the list of those without a document, and whoever checks the
// books reads which of the two it is and why. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { unzipSync } from "fflate";
import { bookingLine, listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, [y] = await unusedYears(call, 1601, 1690);
const year = await call("years", { Name: "Lost receipts " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const tag = randomUUID().slice(0, 8), password = "Lost receipts of " + tag, writer = "Keeps" + tag, reader = "Audits" + tag;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
let days = 0;
const spend = async (Label, Amount, issuer = "") => {
  const ID = randomUUID();
  await call(route, { Ops: [{ ID: randomUUID(), Target: ID, Kind: "expense", Base: 0, Data: { Label, Amount, Date: y + "-03-" + String(++days).padStart(2, "0"), Method: "", Fields: { issuer } } }] });
  return ID;
};
const attach = (Reference) => call(route, { Ops: [{ ID: randomUUID(), Target: randomUUID(), Kind: "attachment", Base: 0, Data: { Label: "Signed", Filename: "signed.pdf", Reference, Date: y + "-03-20", File: Buffer.from("%PDF-1.4 signed").toString("base64") } }] });
const soap = await spend("Soap", 3680, "Holzer & Sons"), charges = await spend("Charges of the bank", 410), rope = await spend("Ropes", 2150), paint = await spend("Paint", 1290);
const stated = async () => (await call(route, {})).ownReceipts || {};
const texts = async (bytes) => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 }), read = await task.promise, pages = [];
  for (let n = 1; n <= read.numPages; n++) pages.push((await (await read.getPage(n)).getTextContent()).items.map(({ str }) => str.trim()).filter(Boolean));
  await task.destroy();
  return pages;
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(phone, name) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: phone, hasTouch: phone, acceptDownloads: true });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: basic(name, password) } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), card = dialog.locator(".own-receipt");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { value: false, configurable: true }));
  const settled = () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  const go = async (to) => {
    await page.goto("about:blank");
    await page.goto(base + "/#" + encodeURIComponent(to) + "/" + year.ID + "/" + ledger.ID);
    await settled();
  };
  await go("Journal");
  return {
    context, page, dialog, card, settled, go,
    details: async (booking) => {
      await page.locator('article [data-booking-detail="' + booking + '"]').first().click();
      await dialog.locator("h3").getByText("Supporting documents").waitFor();
    },
    press: (button) => card.getByRole("button", { name: button, exact: true }).click(),
    title: async (text) => {
      await card.getByRole("heading", { name: text, exact: true }).first().waitFor();
      // Its title has the focus, so that whoever cannot see it is told.
      assert.equal(await page.evaluate(() => document.activeElement.tagName), "H4");
    },
    said: (text) => dialog.locator(".entry-status").getByText(text, { exact: true }).waitFor(),
    close: () => dialog.locator(".entry-close").click(),
    fits: async (where, what) => {
      const report = await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
}

// On the phone: one question with answers to tap, then the sheet, printed for the signature.
async function make() {
  const at = await open(true, writer), { page, card, dialog } = at;
  await at.details(soap);
  await card.getByText("Is the original gone?").waitFor();
  await at.press("Make a substitute receipt");
  await at.title("Substitute receipt");
  await at.fits("#entry-dialog", "the question");
  // Nothing is stored without a reason, nor after going back.
  await at.press("Create substitute receipt");
  assert.equal(await card.getByLabel("Why is there no original?").evaluate((field) => field.validity.valueMissing), true);
  await at.press("Cancel");
  await at.press("Make a substitute receipt");
  await at.press("Receipt lost");
  assert.equal(await card.getByLabel("Why is there no original?").inputValue(), "Receipt lost");
  await at.press("Create substitute receipt");
  await at.said("The substitute receipt is ready. Print it and sign it.");
  await at.title("Substitute receipt");
  for (const text of ["for receipt No. 1", "Holzer & Sons", "Soap", "Receipt lost"]) await card.getByText(text, { exact: true }).waitFor();
  await card.getByText(new RegExp("^Issued on .* by " + writer + ", because the original is missing$")).waitFor();
  await at.fits("#entry-dialog", "the sheet");
  const [file] = await Promise.all([page.waitForEvent("download"), at.press("Print")]), [sheet, ...more] = await texts(await readFile(await file.path()));
  assert.match(file.suggestedFilename(), /^\S.* 1\.pdf$/);
  assert.equal(more.length, 0);
  for (const text of ["Substitute receipt", "for receipt No. 1", "Holzer & Sons", "Soap", "Receipt lost", "Signature"]) assert.ok(sheet.includes(text), text + " is not on the sheet: " + sheet.join(" | "));
  // A photo of the signed sheet still goes with it.
  await dialog.getByRole("button", { name: "Attach receipt" }).waitFor();
  await at.close();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.bookingDetail), soap);

  // Bank charges come without one.
  await at.details(charges);
  await at.press("No receipt needed");
  await at.title("No receipt needed");
  await card.getByText("Whoever checks the books sees the reason beside the booking.").waitFor();
  await at.press("Bank charges");
  await at.press("Save");
  await at.said("Noted: this booking needs no receipt.");
  await at.title("No receipt needed");
  await card.getByText("Bank charges", { exact: true }).waitFor();
  assert.equal(await card.getByRole("button", { name: "Print" }).count(), 0);
  await at.close();
  assert.deepEqual(Object.entries(await stated()).map(([booking, { Proof, Reason, By }]) => [booking, Proof, Reason, By]).sort(), [[soap, "own", "Receipt lost", writer], [charges, "none", "Bank charges", writer]].sort());
  await at.context.close();
}

// In the list neither is missing its receipt any more, each has a mark, and both are found together.
async function find() {
  const at = await open(false, writer), { page, card, dialog } = at, listed = () => page.locator("article [data-booking-detail]:visible").evaluateAll((all) => [...new Set(all.map((b) => b.dataset.bookingDetail))].sort());
  const line = (name) => page.locator("article tr").filter({ has: bookingLine(page, name) });
  await line("Soap").getByTitle("Substitute receipt").waitFor();
  await line("Charges of the bank").getByTitle("No receipt needed").waitFor();
  await page.getByRole("button", { name: "Expenses without a document", exact: true }).click();
  await at.settled();
  assert.deepEqual(await listed(), [rope, paint].sort());

  // Somebody attached the receipt while this page was open: that is shown instead of a second paper for it.
  await at.details(rope);
  await attach(rope);
  await at.press("Make a substitute receipt");
  await at.press("No longer readable");
  await at.press("Create substitute receipt");
  await at.said("This booking has a receipt by now.");
  await dialog.getByRole("link", { name: "Open receipt" }).waitFor();
  assert.equal(await card.getByRole("button").count(), 0);
  await at.close();
  // So it is where somebody has stated something else meanwhile: the form here does not replace what it never showed.
  await at.details(paint);
  await at.press("No receipt needed");
  await at.press("Bank charges");
  await call("events/own-receipt", { Event: ledger.ID, Booking: paint, Proof: "own", Reason: "Receipt lost" });
  await at.press("Save");
  await at.said("This was changed in the meantime. Look at it again.");
  await card.getByText("Receipt lost", { exact: true }).waitFor();
  await at.press("Remove");
  await page.locator(".confirm-step").getByRole("button", { name: "Remove" }).click();
  await at.said("The substitute receipt is removed.");
  await at.close();

  // The other reason, and the whole way back.
  await at.go("Journal");
  await at.details(soap);
  await at.press("Change reason");
  const reason = card.getByLabel("Why is there no original?");
  assert.equal(await reason.inputValue(), "Receipt lost");
  await reason.fill("  Left <in> the car ");
  await at.press("Save");
  await at.said("The reason is changed.");
  await card.getByText("Left <in> the car", { exact: true }).waitFor();
  await at.close();
  await at.details(charges);
  await at.press("Receipt needed after all");
  await at.said("The receipt is missing again.");
  await at.press("No receipt needed");
  await card.getByLabel("Why is none needed?").fill("Fees of March");
  await at.press("Save");
  await at.said("Noted: this booking needs no receipt.");
  await at.close();

  // With its slip the sheet stands where the receipt would.
  await listAction(page, "printSlips");
  await dialog.locator(".slip-count").waitFor();
  const slip = (booking) => dialog.locator('[name="slip"][value="' + booking + '"]');
  await slip(soap).check();
  await slip(charges).check();
  await dialog.getByLabel("Print each receipt below its slip").check();
  const [slips] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), dialog.getByRole("button", { name: "Create PDF" }).click()]), sheets = await texts(await readFile(await slips.path()));
  assert.equal(sheets.length, 2);
  assert.ok(sheets[0].includes("Substitute receipt") && sheets[0].includes("Left <in> the car") && !sheets[1].includes("Substitute receipt"), sheets.join(" || "));
  await at.settled();

  // The package for the auditors has the sheet among its files.
  await at.go("Berichte");
  await page.getByRole("button", { name: "Review package for the whole year" }).click();
  await dialog.getByText("One file for the cash auditors, with a page of contents.").waitFor();
  await at.settled();
  // What a sheet stands in for is not missing any more: only the paint still has nothing.
  await dialog.getByText("1 expense has no receipt.").waitFor();
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), dialog.getByRole("button", { name: "Download everything" }).click()]), held = unzipSync(new Uint8Array(await readFile(await file.path())));
  const files = "01 General cashbook/dateien/", own = Object.keys(held).filter((name) => name.startsWith(files)).sort();
  assert.deepEqual(own, [files + "1_Eigenbeleg.pdf", files + "3_signed.pdf"]);
  assert.ok((await texts(held[own[0]]))[0].includes("Left <in> the car"));
  await at.settled();
  await at.context.close();
}

// Whoever only reads the books sees what stands in for a receipt, and changes nothing about it.
async function audit() {
  const at = await open(false, reader), { page, card, dialog } = at;
  await at.details(soap);
  await card.getByText("Left <in> the car", { exact: true }).waitFor();
  assert.deepEqual(await card.getByRole("button").allInnerTexts(), ["Print"]);
  await at.close();
  await at.details(paint);
  assert.equal(await card.count(), 0);
  await dialog.getByText("No linked documents.").waitFor();
  await at.close();
  await listAction(page, "checkReceipts");
  const check = page.locator("dialog[open]"), shown = check.locator(".check-own");
  // The latest booking comes first: the paint has nothing yet, the ropes their file.
  await check.getByText("No receipt is attached to this booking.").waitFor();
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowRight");
  await shown.getByText("Fees of March", { exact: true }).waitFor();
  await page.keyboard.press("ArrowRight");
  await shown.getByText("Left <in> the car", { exact: true }).waitFor();
  await at.fits("dialog[open]", "the check");
  await page.keyboard.press("Escape");
  await at.context.close();
}
try {
  await make();
  await find();
  await audit();
  // Taken back, the booking is without a receipt again: that is asked first.
  const at = await open(false, writer);
  await at.details(soap);
  await at.press("Remove");
  await at.page.locator(".confirm-step").getByRole("button", { name: "Remove" }).click();
  await at.said("The substitute receipt is removed.");
  assert.deepEqual(Object.keys(await stated()), [charges]);
  await at.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS a lost receipt has a substitute to sign, and bank charges need none");
} finally {
  await browser.close();
}
