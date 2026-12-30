// What a receipt's photo tells by itself: day and amount from the code every
// till in Austria prints. It is read on the device, on the phone where
// receipts are collected as well as in the form of a booking.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { tillPhoto, tillText } from "./till-receipt.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 8);
// The days in a till's code are real ones, so the year is one gone by; every run takes the same.
const named = "Receipt photos ", years = await call("years"), known = years.find((e) => e.Name.startsWith(named));
const y = known ? Number(known.Name.slice(named.length)) : (await unusedYears(call, 2016, 2024))[0];
const year = known || (await call("years", { Name: named + y, Starts: y + "-01-01", Ends: y + "-12-31" }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const booked = async (label) => (await call(route, {})).entries.find((r) => r.Kind === "expense" && r.Data.Label === label)?.Data;
const waiting = () => call("waiting-receipts");
const clear = async () => {
  for (const { ID } of await waiting()) await call("waiting-receipts/change", { ID, Remove: true });
};
await clear();
const until = async (what, check) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(what);
};
const fuel = tillText({ at: y + "-05-03T17:42:08" }), tools = tillText({ at: y + "-06-11T09:05:00", number: "7", sums: ["19,90", "0,00", "0,00", "0,00", "0,00"] });
const survey = "https://example.org/survey?receipt=48213";

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
async function open(phone, where) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage(), errors = [], asked = [], dialog = page.locator("#entry-dialog"), form = dialog.locator("#record");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(base + "/#" + encodeURIComponent(where) + "/" + year.ID + "/" + ledger.ID);
  await page.locator("article h1").waitFor();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  return {
    context, page, errors, asked, dialog, form,
    rows: dialog.locator("[data-collected]"),
    says: dialog.locator(".collected [role=status]"),
    from: form.locator(".from-code"),
    value: (name) => form.locator("[name=" + name + "]").inputValue(),
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await dialog.evaluate((d) => document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth), what + " is wider than the screen");
    },
  };
}

// On the way: the sheet shows what each code says, and the server keeps it with the receipt.
async function collect() {
  const at = await open(true, "Übersicht"), { page, context, dialog, rows, says } = at;
  const sheet = async () => {
    await page.locator('#tabbar [data-act="quickRecord"]').click();
    await page.getByRole("button", { name: "Photograph receipts" }).click();
    await says.getByText("Loading…").waitFor({ state: "detached" });
  };
  const take = async (photo) => dialog.locator('[data-collect="photo"]').setInputFiles(photo), online = () => page.evaluate(() => void dispatchEvent(new Event("online")));
  // What the line of a receipt shows of its code, if anything.
  const code = async (n) => (await rows.nth(n - 1).locator(".collected-code").isVisible()) && (await rows.nth(n - 1).locator(".collected-code").textContent()).replace(/\s/g, " ");
  const sent = (n) => rows.nth(n - 1).getByText("Was without a network, now sent.").waitFor();
  // Where the reader could not be fetched, as without a network, the photo is kept without its code. That is read before the photo is sent.
  await page.route("**/receipt-code.js*", (r) => r.abort());
  await sheet();
  await says.getByText("With the square code of a till receipt in the photo, day and amount are filled in by themselves.").waitFor();
  await context.setOffline(true);
  await take(await tillPhoto({ code: fuel, shop: survey }));
  await rows.first().getByText("on this phone", { exact: true }).waitFor();
  assert.equal(await code(1), false);
  // Each try asks for the reader by another address, as browsers keep in mind what did not arrive.
  const tries = at.asked.filter((url) => url.includes("receipt-code.js"));
  assert.ok(tries.length > 1 && new Set(tries).size === tries.length, tries.join());
  await page.unroute("**/receipt-code.js*");
  await context.setOffline(false);
  await online();
  await sent(1);
  assert.equal(await code(1), "€ 69,30 · 03/05/" + y + ", 17:42");
  await says.getByText("1 receipt is waiting for its booking").waitFor();
  await says.getByText("Day and amount are from the code on the receipt, the text follows later, on the computer too.").waitFor();
  // Once it is there, it reads without a network too, and what it says is kept on the phone with the photo.
  await context.setOffline(true);
  await take(await tillPhoto({ code: tools, turn: -5 }));
  await rows.nth(1).getByText("on this phone", { exact: true }).waitFor();
  assert.equal(await code(2), "€ 19,90 · 11/06/" + y + ", 09:05");
  const held = await page.evaluate(() => new Promise((done) => {
    const asked = indexedDB.open("bonfire-receipts");
    asked.onsuccess = () => (asked.result.transaction("receipts").objectStore("receipts").getAll().onsuccess = (e) => (asked.result.close(), done(e.target.result.map((r) => [r.Printed, r.Amount, r.looked]))));
  }));
  assert.deepEqual(held, [[y + "-06-11T09:05", 1990, true]]);
  await context.setOffline(false);
  await online();
  await sent(2);
  // A receipt without a code, and one whose code says no amount: both are kept like any other.
  await take(await tillPhoto({ shop: survey }));
  await says.getByText("3 receipts are waiting for their booking").waitFor();
  await take(await tillPhoto({ code: tillText({ at: y + "-07-01T12:00:00", sums: ["-5,00", "0,00", "0,00", "0,00", "0,00"] }) }));
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  assert.deepEqual((await waiting()).map((r) => [r.Printed, r.Amount]), [[y + "-05-03T17:42", 6930], [y + "-06-11T09:05", 1990], ["", 0], [y + "-07-01T12:00", 0]]);
  assert.deepEqual([await code(3), await code(4)], [false, "01/07/" + y + ", 12:00"]);
  await says.getByText("What is still missing follows later, on the computer too.").waitFor();
  await at.fits("phone collecting");
  assert.deepEqual(at.asked.filter((url) => !url.startsWith(base + "/") && !/^(data|blob):/.test(url)), [], "the photo goes nowhere else");
  assert.deepEqual(at.errors, []);
  await context.close();
}

// At the computer the booking starts from what the code says.
async function book() {
  const at = await open(false, "Journal"), { page, dialog, form, from, value } = at, says = (text) => from.getByText(text, { exact: true }).waitFor();
  const both = "Day and amount from the code on the receipt";
  await page.getByRole("button", { name: "Book receipts (4)" }).click();
  await dialog.locator(".receipt-pages canvas, .receipt-pages img").first().waitFor();
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-03", "69,30"]);
  await says(both);
  assert.match(await form.locator("[name=amount]").evaluate((input) => (input.getAttribute("aria-describedby") || "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ")), new RegExp(both));
  await at.fits("computer booking");
  // What is changed by hand is no longer the code's.
  await form.locator("[name=amount]").fill("60");
  await says("Day from the code on the receipt");
  await form.locator("[name=Date]").fill(y + "-05-04");
  await until("nothing is left of it", async () => !(await from.count()));
  assert.equal(await form.locator("[name=amount]").getAttribute("aria-describedby"), null);
  await form.locator("[name=amount]").fill("69,30");
  await says("Amount from the code on the receipt");
  // The values go along to another type, and through one without an amount.
  const type = dialog.locator("[name=type]");
  await type.selectOption("bill");
  await says("Amount from the code on the receipt");
  await dialog.getByRole("button", { name: "Add to a booking", exact: true }).click();
  await dialog.getByRole("button", { name: "New booking", exact: true }).click();
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-04", "69,30"]);
  await type.selectOption("expense");
  await form.locator("[name=Date]").fill(y + "-05-03");
  await says(both);
  // An entry the page's reload interrupted still tells where they are from.
  await form.locator("[name=Label]").fill("Fuel " + tag);
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await says(both);
  await dialog.getByRole("button", { name: "Save and next receipt", exact: true }).click();
  await dialog.locator(".check-count").getByText("Receipt 2 of 4").waitFor();
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-06-11", "19,90"], "the next one's");
  const { Amount, Date: day } = await booked("Fuel " + tag);
  assert.deepEqual([Amount, day], [6930, y + "-05-03"]);
  await dialog.getByRole("button", { name: "Later", exact: true }).click();
  await dialog.locator(".check-count").getByText("Receipt 3 of 4").waitFor();
  assert.deepEqual([await value("amount"), await from.count()], ["", 0]);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// A photo taken for a booking fills in what is still free, and takes it along when it goes.
async function direct() {
  const at = await open(true, "Journal"), { page, dialog, form, from, value } = at, says = (text) => from.getByText(text, { exact: true }).waitFor();
  const start = async () => {
    await page.locator('#tabbar [data-act="quickRecord"]').click();
    await page.getByRole("button", { name: "Expense with receipt" }).click();
    await form.waitFor();
  };
  const choose = async (...photos) => form.locator("[name=file]").setInputFiles(photos), first = await tillPhoto({ code: fuel }), second = await tillPhoto({ code: tools, name: "other.jpg" });
  await start();
  const empty = await value("Date");
  await choose(first);
  await says("Day and amount from the code on the receipt");
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-03", "69,30"]);
  await at.fits("phone booking");
  // A second page without a code changes nothing; another receipt leaves nobody to say which it is.
  await choose(first, await tillPhoto({ name: "back.jpg" }));
  await dialog.getByText("2 pages will be saved as one PDF").waitFor();
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-03", "69,30"]);
  await choose(first, second);
  await until("neither is filled in", async () => (await value("amount")) === "" && (await value("Date")) === empty);
  await choose(second);
  await says("Day and amount from the code on the receipt");
  await dialog.getByRole("button", { name: "Remove the receipt", exact: true }).click();
  await until("both go with the photo", async () => (await value("amount")) === "" && (await value("Date")) === empty && !(await from.count()));
  // What was typed before stays.
  await form.locator("[name=amount]").fill("12");
  await form.locator("[name=Date]").fill(y + "-09-09");
  await choose(second);
  await dialog.getByRole("button", { name: "Remove the receipt", exact: true }).waitFor();
  await page.waitForTimeout(800);
  assert.deepEqual([await value("Date"), await value("amount"), await from.count()], [y + "-09-09", "12", 0]);
  await dialog.locator(".entry-close").click();
  await dialog.waitFor({ state: "hidden" });
  // A receipt of another year is named: its day is not one of these books.
  await start();
  await choose(await tillPhoto({ code: tillText({ at: "2025-12-30T08:15:00" }) }));
  await says("Amount from the code on the receipt");
  await says("The receipt is from 30/12/2025, outside this fiscal year.");
  assert.deepEqual([await value("Date"), await value("amount")], [empty, "69,30"]);
  await at.fits("phone booking of another year");
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

try {
  await collect();
  await book();
  await direct();
} finally {
  await clear();
  await browser.close();
}
console.log("Day and amount are taken from a till receipt's code");
