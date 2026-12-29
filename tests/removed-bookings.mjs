// A booking is deleted together with its receipts. For a moment that can be
// undone, and later the booking is entered again from the list of deleted ones,
// in its place and with its receipts. A receipt filed under the wrong booking
// moves to another one without its file being chosen again.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { countID } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 2900, 2999), day = y + "-03-05", shown = "05/03/" + y;
const year = await call("years", { Name: "Deletions " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: day, ...Data } });
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
// What a document is and its file go as two entries, as the page sends them.
const receipt = async (Reference, Filename, bytes) => {
  const Fields = { sha256: digest(bytes), size: String(bytes.length) }, about = op("attachment", { Label: Filename, Filename, Reference, Fields });
  return [about, op("attachment-file", { Label: Filename, Reference: about.Target, File: bytes.toString("base64"), Fields: { ...Fields, revision: "1" } }, await countID("file", about.Target, "1"))];
};
const paper = Buffer.from("%PDF-1.4\n%invented invoice " + y + "\n");
const photo = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#dddddd" } }).jpeg().toBuffer();
const spent = (Label, Amount) => op("expense", { Label, Amount, Method: "Bar", Fields: { issuer: "Synthetic smithy" } });
const couplings = spent("Couplings", 4100), gate = spent("Gate repaired", 26800), hoses = spent("Hoses", 5200);
await call(route, { Ops: [couplings, gate, hoses] });
for (const [name, bytes] of [["invoice.pdf", paper], ["photo.jpg", photo]]) await call(route, { Ops: await receipt(gate.Target, name, bytes) });
await call("slips", { Event: ledger.ID, Entries: [couplings, gate, hoses].map((o, i) => ({ ID: o.Target, Number: i + 1, Revision: 1 })) });

const state = async () => {
  const { entries, slips, removed } = await call(route, {});
  const bookings = entries.filter((r) => r.Kind === "expense");
  return {
    removed, bookings: bookings.map((r) => r.Data.Label).sort(),
    files: entries.filter((r) => r.Kind === "attachment").map((r) => bookings.find((b) => b.ID === r.Data.Reference)?.Data.Label + " " + digest(Buffer.from(r.Data.File, "base64"))).sort(),
    // The slip printed for each booking, and whether it is of its present version.
    slips: bookings.map((r) => r.Data.Label + " " + slips[r.ID]?.[0] + " " + (slips[r.ID]?.[1] === r.Revision)).sort(),
  };
};
const files = [digest(paper), digest(photo)].map((sum) => "Gate repaired " + sum).sort();
const whole = { removed: 0, bookings: ["Couplings", "Gate repaired", "Hoses"], files, slips: ["Couplings 1 true", "Gate repaired 2 true", "Hoses 3 true"] };
assert.deepEqual(await state(), whole);

// The text as read, without the kinds of space and line it is set with.
const words = async (part) => (await part.innerText()).replace(/\s+/g, " ");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const visit = async (phone, user = admin) => {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone }), errors = [];
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: user } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), ask = page.locator("dialog.confirm-step");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The page's timers can be run ahead; its clock goes on by itself.
  await page.clock.install();
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  const row = (label) => page.locator(".journal tbody tr").filter({ hasText: label });
  await row("Gate repaired").waitFor();
  return {
    context, page, dialog, ask, errors, row,
    bar: page.locator("#discarded"), list: page.locator("#removed-bookings"), says: page.locator("#confirmation"),
    settled: () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]')),
    // Each booking of the list with its number, the latest first.
    listed: () => page.locator(".journal tbody tr").evaluateAll((all) => all.map((tr) => tr.querySelector(".booking-description").firstChild.textContent + " " + tr.querySelector(".journal-no").textContent)),
    details: async (label) => {
      await row(label).locator("[data-booking-detail]").click();
      await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
    },
    plain: async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
};
const ordered = ["Hoses No. 3", "Gate repaired No. 2", "Couplings No. 1"];

// Deletes a booking from its details, with a reason. The form and the question
// say what becomes of its receipts, if it has any.
async function remove({ details, dialog, ask, bar }, label, act, kept) {
  await details(label);
  const box = dialog.locator("details.booking-manage"), said = async (part) => (await words(part)).includes("kept with the deleted booking");
  await box.locator("summary").click();
  await box.locator("[name=reason]").fill("Entered twice");
  assert.equal(await said(box), !!kept);
  await box.getByRole("button", { name: act, exact: true }).click();
  await ask.getByRole("heading", { name: "Delete this booking?" }).waitFor();
  assert.equal(await said(ask), !!kept);
  if (kept) assert.deepEqual([await box.getByText(kept, { exact: true }).count(), await ask.getByText(kept, { exact: true }).count()], [1, 1]);
  await ask.getByRole("button", { name: act, exact: true }).click();
  await bar.getByRole("button", { name: "Undo", exact: true }).waitFor();
}

async function undone(at) {
  const { page, bar, listed, says, settled, row, plain, dialog, ask, details } = at;
  assert.deepEqual(await listed(), ordered);
  // A question answered with Cancel deletes nothing.
  await details("Gate repaired");
  await dialog.locator("details.booking-manage summary").click();
  await dialog.locator("#booking-delete button").click();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Back to entries" }).click();
  assert.deepEqual(await state(), whole);
  await remove(at, "Gate repaired", "Delete booking and receipts", "The receipts are kept with the deleted booking.");
  assert.equal(await dialog.evaluate((d) => d.open), false);
  assert.match(await words(bar), /^Deleted: Gate repaired · € 268,00 Undo \(\d+ s\)$/);
  assert.deepEqual(await listed(), ["Hoses No. 2", "Couplings No. 1"]);
  assert.deepEqual(await state(), { removed: 1, bookings: ["Couplings", "Hoses"], files: [], slips: ["Couplings 1 true", "Hoses 3 true"] });
  await plain("the offer to undo");
  // The time runs down, and stands while the keyboard is on it.
  const left = async () => Number(/\((\d+) s\)/.exec(await words(bar))[1]), before = await left();
  await page.clock.runFor(3000);
  assert.ok(before - await left() >= 3, "The seconds do not run down.");
  await bar.getByRole("button").focus();
  await page.clock.runFor(30000);
  assert.ok(await left() > 0);
  // An answer lost on the way leaves the offer, and asking again makes no second booking.
  let lost = 0;
  await page.route("**/api/events/removed", async (r) => {
    await r.fetch();
    lost++;
    await r.abort("failed");
  }, { times: 1 });
  await bar.getByRole("button", { name: "Undo" }).click();
  await page.locator("#notice").getByText("The server could not be reached", { exact: false }).waitFor();
  assert.deepEqual([lost, await bar.getByRole("button", { name: "Undo" }).count()], [1, 1]);
  await bar.getByRole("button", { name: "Undo" }).click();
  await says.getByText("The booking is back.").waitFor();
  await settled();
  assert.equal(await bar.textContent(), "");
  assert.deepEqual(await listed(), ordered);
  assert.equal(await row("Gate repaired").locator(".doc-mark").count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.closest("tr")?.innerText.includes("Gate repaired")), true);
  assert.deepEqual(await state(), whole);
}

async function enteredAgain(at) {
  const { page, bar, list, listed, says, settled, dialog, plain } = at;
  assert.equal(await list.count(), 0);
  await remove(at, "Gate repaired", "Delete booking and receipts", "The receipts are kept with the deleted booking.");
  await page.mouse.move(2, 2);
  await page.clock.runFor(21000);
  assert.equal(await bar.textContent(), "");
  // The list is folded and says how many it holds; who may see the reason opens it.
  assert.equal(await list.evaluate((d) => d.open), false);
  assert.equal(await words(list.locator("summary")), "Deleted bookings 1");
  await list.locator("summary").click();
  const item = list.locator("li");
  await item.getByText("Gate repaired").waitFor();
  assert.match(await words(item), new RegExp("^Gate repaired −€ 268,00 " + shown + " · Synthetic smithy · With a document Deleted on \\d\\d/\\d\\d/\\d{4} by leitung Enter again View reason$"));
  await item.getByRole("button", { name: "View reason" }).click();
  await item.getByText("Entered twice", { exact: true }).waitFor();
  await plain("the list of deleted bookings");
  await item.getByRole("button", { name: "Enter again" }).click();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  assert.deepEqual((await dialog.locator(".booking-documents strong").allInnerTexts()).sort(), ["invoice.pdf", "photo.jpg"]);
  assert.equal(await says.innerText(), "The booking is back.");
  await dialog.getByRole("button", { name: "Back to entries" }).click();
  await settled();
  assert.deepEqual([await listed(), await list.count()], [ordered, 0]);
  assert.deepEqual(await state(), whole);
}

// On a phone, by an account that may not read reasons: without a receipt, and one somebody else brought back.
async function byWriter(at) {
  const { page, bar, list, dialog, settled, plain, listed } = at;
  await remove(at, "Hoses", "Delete booking");
  // The page's end scrolls clear of the offer, which stands above the bar.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const edges = await page.evaluate(() => [["#removed-bookings", "bottom"], ["#discarded", "top"], ["#discarded", "bottom"], ["#tabbar", "top"]].map(([part, edge]) => document.querySelector(part).getBoundingClientRect()[edge]));
  assert.deepEqual(edges, edges.toSorted((a, b) => a - b), "The offer covers the list or the bar.");
  await plain("the offer on a phone");
  // Left alone it goes, also from another page.
  await page.clock.runFor(21000);
  assert.equal(await bar.textContent(), "");
  await list.locator("summary").click();
  await list.getByRole("button", { name: "Enter again" }).waitFor();
  assert.equal(await list.getByRole("button", { name: "View reason" }).count(), 0);
  assert.doesNotMatch(await list.innerText(), /With a document|Entered twice/);
  await plain("the list on a phone");
  const [{ ID }] = await call("events/removed?event=" + ledger.ID), { ID: back } = await call("events/removed", { Event: ledger.ID, Removal: ID });
  await list.getByRole("button", { name: "Enter again" }).click();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  await dialog.getByRole("button", { name: "Back to entries" }).click();
  await settled();
  assert.deepEqual(await listed(), ordered);
  assert.equal((await call(route, {})).entries.filter((r) => r.ID === back).length, 1);
  assert.deepEqual(await state(), whole);
}

async function receiptMoves({ page, dialog, details, settled }) {
  const sent = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/online?")) sent.push(...(r.postDataJSON().Ops || []).map((o) => o.Kind));
  });
  await details("Gate repaired");
  await dialog.locator(".booking-documents li").filter({ hasText: "invoice.pdf" }).locator("[data-edit]").click();
  const form = dialog.locator("#record");
  await form.getByText("The stored file stays unless another one is chosen: invoice.pdf").waitFor();
  await form.locator(".pick-row").filter({ hasText: "Hoses" }).click();
  await form.locator("[name=Note]").fill("Belongs to the hoses");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await dialog.waitFor({ state: "hidden" });
  await settled();
  assert.deepEqual(sent, ["attachment"]);
  assert.deepEqual((await state()).files, ["Gate repaired " + digest(photo), "Hoses " + digest(paper)].sort());
  await details("Hoses");
  const href = await dialog.getByRole("link", { name: "Open receipt" }).getAttribute("href"), file = await page.request.get(new URL(href, base).href);
  assert.equal(digest(await file.body()), digest(paper));
  // Its one receipt goes with it.
  await dialog.locator("details.booking-manage summary").click();
  await dialog.getByText("The receipt is kept with the deleted booking.").waitFor();
  assert.equal(await dialog.locator("#booking-delete button").innerText(), "Delete booking and receipt");
}

try {
  const desk = await visit(false);
  await undone(desk);
  await enteredAgain(desk);
  assert.deepEqual(desk.errors, []);
  await desk.context.close();

  const names = { Write: "removals-write-" + y + "@example.invalid", Read: "removals-read-" + y + "@example.invalid" }, Password = randomUUID() + "Aa1!";
  for (const [Role, Name] of Object.entries(names)) await createUser(admin, { Name, Password, Role, Event: ledger.ID });
  const phone = await visit(true, basic(names.Write, Password));
  await byWriter(phone);
  await receiptMoves(phone);
  assert.deepEqual(phone.errors, []);
  await phone.context.close();

  // An account that only reads is offered none of it.
  await call("events/entries", { Event: ledger.ID, Target: couplings.Target, Revision: 1, Action: "remove", Reason: "Entered twice", Request: randomUUID() });
  const reader = await visit(true, basic(names.Read, Password));
  assert.equal(await reader.row("Couplings").count(), 0);
  await reader.details("Gate repaired");
  assert.deepEqual([await reader.list.count(), await reader.dialog.locator("details.booking-manage").count()], [0, 0]);
  console.log("PASS a booking is deleted with its receipts, comes back by undo or from the list, and a receipt moves without its file");
} finally {
  await browser.close();
}
