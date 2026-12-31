// What becomes of a receipt's photo by itself: day and amount are taken from
// the code every till in Austria prints, and the receipt is cut out of the
// photo like a scan once the person says so. Both happen on the device, on the
// phone where receipts are collected as well as in the form of a booking.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { tillCodeIn } from "../web/receipt-code.js";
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
// A picture as it was stored or chosen: its size, how light its four corners are, and what its code says.
async function look(bytes) {
  const { data, info: { width, height } } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const corners = [[6, 6], [width - 7, 6], [width - 7, height - 7], [6, height - 7]].map(([x, y]) => Math.min(...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)));
  return { width, height, corners, code: await tillCodeIn({ width, height, data: new Uint8ClampedArray(data) }, y + "-12-31") };
}
const near = (n, wanted, by) => Math.abs(n - wanted) <= by;
const crops = "Crop and save", leaves = "Leave the photo as it is";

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
  const crop = page.locator(".receipt-crop");
  return {
    context, page, errors, asked, dialog, form, crop,
    // What is answered once the question about a photo comes up. The one about the next photo may follow at once.
    answer: async (name) => {
      const question = await crop.elementHandle();
      await crop.getByRole("button", { name, exact: true }).click();
      await page.waitForFunction((d) => !d.isConnected, question);
    },
    rows: dialog.locator("[data-collected]"),
    says: dialog.locator(".collected [role=status]"),
    from: form.locator(".from-code"),
    value: (name) => form.locator("[name=" + name + "]").inputValue(),
    fits: async (what, part = "#entry-dialog") => {
      const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.locator(part).evaluate((d) => document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth), what + " is wider than the screen");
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
  const online = () => page.evaluate(() => void dispatchEvent(new Event("online"))), take = async (photo, name) => {
    await dialog.locator('[data-collect="photo"]').setInputFiles(photo);
    await at.answer(name);
  };
  const stored = async (n) => look(await (await context.request.get(base + "/api/waiting-receipts/file?id=" + (await waiting())[n - 1].ID)).body());
  // What the line of a receipt shows of its code, if anything.
  const code = async (n) => (await rows.nth(n - 1).locator(".collected-code").isVisible()) && (await rows.nth(n - 1).locator(".collected-code").textContent()).replace(/\s/g, " ");
  const sent = (n) => rows.nth(n - 1).getByText("Was without a network, now sent.").waitFor();
  // Where the reader could not be fetched, as without a network, the photo is kept without its code. That is read before the photo is sent.
  await page.route("**/receipt-code.js*", (r) => r.abort());
  await sheet();
  await says.getByText("With the square code of a till receipt in the photo, day and amount are filled in by themselves.").waitFor();
  await context.setOffline(true);
  await take(await tillPhoto({ code: fuel, shop: survey }), crops);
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
  // The receipt alone was kept, straight and white up to its edges, in the detail of its photo.
  const cut = await stored(1);
  assert.ok(near(cut.width, 800, 12) && near(cut.height, 1700, 20) && cut.corners.every((light) => light > 235), JSON.stringify(cut));
  assert.equal(cut.code?.Text, fuel);
  // Once it is there, it reads without a network too, and what it says is kept on the phone with the photo.
  await context.setOffline(true);
  await take(await tillPhoto({ code: tools, turn: -5 }), leaves);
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
  const whole = await stored(2);
  assert.ok(whole.width === 1500 && whole.height === 2000 && whole.corners.every((light) => light < 90), "the photo stays as it was: " + JSON.stringify(whole));
  // A receipt without a code, and one whose code says no amount: both are kept like any other.
  await take(await tillPhoto({ shop: survey }), "Close");
  await says.getByText("3 receipts are waiting for their booking").waitFor();
  await take(await tillPhoto({ code: tillText({ at: y + "-07-01T12:00:00", sums: ["-5,00", "0,00", "0,00", "0,00", "0,00"] }) }), crops);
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
  const first = await tillPhoto({ code: fuel }), second = await tillPhoto({ code: tools, name: "other.jpg" }), again = await tillPhoto({ code: fuel, turn: -5, name: "again.jpg" });
  const twin = await tillPhoto({ code: tillText({ at: y + "-05-03T17:42:31", number: "48214" }), name: "twin.jpg" });
  // photos: each with what is answered about it.
  const choose = async (...photos) => {
    await form.locator("[name=file]").setInputFiles(photos.map(([photo]) => photo));
    for (const [, name] of photos) await at.answer(name);
  };
  await start();
  const empty = await value("Date");
  await choose([first, "Crop"]);
  await says("Day and amount from the code on the receipt");
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-03", "69,30"]);
  await at.fits("phone booking");
  // A second page without a code changes nothing; another receipt leaves nobody to say which it is.
  await choose([first, "Crop"], [await tillPhoto({ name: "back.jpg" }), leaves]);
  await dialog.getByText("2 pages will be saved as one PDF").waitFor();
  assert.deepEqual([await value("Date"), await value("amount")], [y + "-05-03", "69,30"]);
  const neither = () => until("neither is filled in", async () => (await value("amount")) === "" && (await value("Date")) === empty);
  await choose([first, leaves], [second, "Crop"]);
  await neither();
  // Photographed twice, a receipt is still one. Another of the same minute and amount is not.
  await choose([first, leaves], [again, leaves]);
  await says("Day and amount from the code on the receipt");
  await choose([first, leaves], [twin, leaves]);
  await neither();
  // Nor is it the only one beside a receipt whose code says neither a day nor an amount.
  await choose([first, leaves], [await tillPhoto({ code: tillText({ at: "2001-01-01T00:00:00", sums: Array(5).fill("0,00") }), name: "unset.jpg" }), leaves]);
  await neither();
  await choose([second, "Crop"]);
  await says("Day and amount from the code on the receipt");
  await dialog.getByRole("button", { name: "Remove the receipt", exact: true }).click();
  await until("both go with the photo", async () => (await value("amount")) === "" && (await value("Date")) === empty && !(await from.count()));
  // An amount typed over it stays, also where it says the same in the end.
  await choose([second, "Crop"]);
  await says("Day and amount from the code on the receipt");
  await form.locator("[name=amount]").fill("12");
  await form.locator("[name=amount]").fill("19,90");
  await says("Day and amount from the code on the receipt");
  await dialog.getByRole("button", { name: "Remove the receipt", exact: true }).click();
  await until("the day goes with the photo", async () => (await value("Date")) === empty && !(await from.count()));
  assert.equal(await value("amount"), "19,90");
  // What was typed before stays.
  await form.locator("[name=amount]").fill("12");
  await form.locator("[name=Date]").fill(y + "-09-09");
  await choose([second, "Crop"]);
  await dialog.getByRole("button", { name: "Remove the receipt", exact: true }).waitFor();
  await page.waitForTimeout(800);
  assert.deepEqual([await value("Date"), await value("amount"), await from.count()], [y + "-09-09", "12", 0]);
  await dialog.locator(".entry-close").click();
  await dialog.waitFor({ state: "hidden" });
  // A receipt of another year is named: its day is not one of these books.
  await start();
  await choose([await tillPhoto({ code: tillText({ at: "2025-12-30T08:15:00" }) }), leaves]);
  await says("Amount from the code on the receipt");
  await says("The receipt is from 30/12/2025, outside this fiscal year.");
  assert.deepEqual([await value("Date"), await value("amount")], [empty, "69,30"]);
  await at.fits("phone booking of another year");
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// The question itself: its corners go where they are dragged or moved to, and what lies within them is what is cut out.
async function adjust() {
  const at = await open(false, "Journal"), { page, dialog, form, crop } = at, corner = (name) => crop.getByRole("button", { name: name + " corner", exact: true });
  const middle = async (name) => {
    const { x, y: top, width, height } = await corner(name).boundingBox();
    return [x + width / 2, top + height / 2];
  };
  const drag = async (name, x, down) => {
    const [fromX, fromY] = await middle(name);
    // Held at its rim, a corner moves as far as the pointer does, not under it.
    await page.mouse.move(fromX + 9, fromY + 9);
    await page.mouse.down();
    await page.mouse.move(fromX + 9 + x / 2, fromY + 9 + down / 2);
    await page.mouse.move(fromX + 9 + x, fromY + 9 + down);
    await page.mouse.up();
    // Let go, it stays there, whatever the pointer does over it.
    await page.mouse.move(fromX + 4 + x, fromY + 4 + down);
    const [toX, toY] = await middle(name);
    return [toX - fromX, toY - fromY];
  };
  const chosen = async (n = 0) => look(Buffer.from(await form.locator("[name=file]").evaluate(async (input, n) => [...new Uint8Array(await input.files[n].arrayBuffer())], n)));
  await page.locator('article [data-act="focusEntry"]').first().click();
  await form.waitFor();
  const photo = await tillPhoto({ code: fuel, name: "Receipt from May.jpeg" });
  await form.locator("[name=file]").setInputFiles(photo);
  await crop.getByText("The edge has already been found. If it does not fit, drag a corner.").waitFor();
  assert.equal(await crop.getByRole("button", { name: "Crop", exact: true }).evaluate((b) => b === document.activeElement), true);
  await at.fits("crop on a computer", ".receipt-crop");
  // The paper is 800 of the photo's 1500 points wide and 1700 of 2000 high, turned by four degrees around the middle.
  const view = await crop.locator(".crop-view").boundingBox(), turned = (x, top) => [Math.cos(Math.PI / 45), Math.sin(Math.PI / 45)].map((_, i, [c, s]) => (i ? 1000 + (x - 750) * s + (top - 1000) * c : 750 + (x - 750) * c - (top - 1000) * s));
  for (const [name, x, top] of [["Top left", 350, 150], ["Top right", 1150, 150], ["Bottom right", 1150, 1850], ["Bottom left", 350, 1850]]) {
    const [wantedX, wantedY] = turned(x, top), [isX, isY] = await middle(name);
    assert.ok(near(isX - view.x, (wantedX / 1500) * view.width, 2) && near(isY - view.y, (wantedY / 2000) * view.height, 2), name + ": " + [isX - view.x, isY - view.y]);
  }
  // Down to the half of the receipt, below which is its code.
  const half = view.height * (850 / 2000);
  for (const name of ["Bottom left", "Bottom right"]) {
    const [x, down] = await drag(name, half * Math.sin(Math.PI / 45), -half * Math.cos(Math.PI / 45));
    assert.ok(near(x, half * Math.sin(Math.PI / 45), 1.5) && near(down, -half * Math.cos(Math.PI / 45), 1.5), name + " went " + [x, down]);
  }
  // A corner never passes the line between its neighbours, however far it is dragged.
  const [, below] = await middle("Bottom right");
  await drag("Top right", 0, 900);
  assert.ok((await middle("Top right"))[1] < below, "the corners still go around the receipt");
  await corner("Top right").focus();
  // The arrow keys move the one in focus, with Shift in large steps.
  const [startX, startY] = await middle("Top right");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowUp");
  const [movedX, movedY] = await middle("Top right");
  assert.ok(near(movedX - startX, -view.width * 0.01, 1) && near(movedY - startY, -view.height * 0.05, 1), "moved by " + [movedX - startX, movedY - startY]);
  // Not beyond the photo.
  for (let i = 0; i < 22; i++) await page.keyboard.press("Shift+ArrowUp");
  assert.ok(near((await middle("Top right"))[1], view.y, 1));
  const [atX, atY] = [((await middle("Top right"))[0] - view.x) / view.width, 0], [wantedX, wantedY] = turned(1150, 150);
  await drag("Top right", (wantedX / 1500 - atX) * view.width, (wantedY / 2000 - atY) * view.height);
  await at.answer("Crop");
  const cut = await chosen();
  assert.ok(near(cut.width, 800, 20) && near(cut.height, 850, 25) && cut.corners.every((light) => light > 235) && !cut.code, JSON.stringify(cut));
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files[0].name), "Receipt from May.jpg");
  // The code belongs to the photo, also where it was cut off.
  await at.from.getByText("Day and amount from the code on the receipt", { exact: true }).waitFor();
  // A page cut out keeps its place among the others.
  await form.locator("[data-add-pages]:not([data-take-photo])").setInputFiles([await tillPhoto({ name: "two.jpg" }), await tillPhoto({ name: "three.jpg", turn: -6 })]);
  await at.answer("Crop");
  await at.answer("Leave the photo as it is");
  await dialog.getByText("3 pages will be saved as one PDF").waitFor();
  assert.deepEqual(await Promise.all([0, 1, 2].map(async (n) => (await chosen(n)).width > 1400)), [false, false, true]);
  // A phone stores a large photo lying down, with a note which way is up. It is cut out upright, in the size photos are stored at most.
  const large = await sharp(photo.buffer).rotate(-90).resize(4000, 3000).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.equal((await sharp(large).metadata()).width, 4000);
  await form.locator("[name=file]").setInputFiles({ ...photo, buffer: large });
  await at.answer("Crop");
  const upright = await chosen();
  assert.ok(near(upright.width, 1129, 14) && upright.height === 2400 && upright.corners.every((light) => light > 235), JSON.stringify(upright));
  assert.equal(upright.code?.Amount, 6930);
  // Where the browser cannot make a picture of it, the photo stays, and the question says so.
  await page.evaluate(() => (HTMLCanvasElement.prototype.toBlob = (done) => done(null)));
  await form.locator("[name=file]").setInputFiles(photo);
  await crop.getByRole("button", { name: "Crop", exact: true }).click();
  await crop.getByText("This photo cannot be cropped here. It stays as it is.").waitFor();
  assert.equal(await crop.getByRole("button", { name: "Crop", exact: true }).count(), 0);
  await page.keyboard.press("Enter");
  await crop.waitFor({ state: "detached" });
  assert.equal((await chosen()).width, 1500);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// Several at once, and what becomes of a question nobody answers.
async function unanswered() {
  await clear();
  const at = await open(true, "Übersicht"), { page, context, dialog, crop, rows, says } = at;
  const sheet = async () => {
    await page.locator('#tabbar [data-act="quickRecord"]').click();
    await page.getByRole("button", { name: "Photograph receipts" }).click();
    await says.getByText("Loading…").waitFor({ state: "detached" });
  };
  const widths = async () => Promise.all((await waiting()).map(async ({ ID }) => sharp(await (await context.request.get(base + "/api/waiting-receipts/file?id=" + ID)).body()).metadata().then(({ width }) => (width > 1400 ? "photo" : "cut"), () => "no picture")));
  // Both from one look at the list, or the one before would pass for the last.
  const arrived = (n, how) => async () => {
    const list = await widths();
    return list.length === n && list.at(-1) === how;
  };
  const plain = { name: "plain.jpg", mimeType: "image/jpeg", buffer: await sharp({ create: { width: 1500, height: 2000, channels: 3, background: "#dddddd" } }).jpeg().toBuffer() };
  const bill = { name: "bill.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%invented\n") }, till = (name) => tillPhoto({ code: fuel, name });
  // Decoding a photo waits until the test lets it, as on a slow phone.
  const slow = () => page.evaluate(() => {
    const decode = createImageBitmap, gate = new Promise((done) => (window.letThrough = done));
    window.createImageBitmap = async (...of) => (await gate, decode(...of));
  });
  await sheet();
  // Each photo with an edge is asked about, one after the other; a file and a photo without one are not.
  await dialog.locator('[data-collect="files"]').setInputFiles([await till("one.jpg"), bill, plain, await till("two.jpg")]);
  await crop.waitFor();
  assert.equal(await crop.count(), 1);
  // All of them are on the phone before the first answer.
  await until("all are kept on the device", () => page.evaluate(() => new Promise((done) => {
    const asked = indexedDB.open("bonfire-receipts");
    asked.onsuccess = () => (asked.result.transaction("receipts").objectStore("receipts").count().onsuccess = (e) => (asked.result.close(), done(e.target.result >= 2)));
  })));
  // What nobody is asked about does not wait for the answers.
  await until("the bill is sent meanwhile", async () => (await waiting()).length === 1);
  for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await at.fits("crop at " + width + " x " + height, ".receipt-crop");
    assert.ok(await crop.evaluate((d) => d.scrollHeight <= d.clientHeight), "all of it is in sight at " + width + " x " + height);
  }
  await at.answer(leaves);
  await at.answer(crops);
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  assert.deepEqual(await widths(), ["photo", "no picture", "photo", "cut"]);
  // Its line shows the receipt as it was cut out: its corner is paper, not the table.
  assert.ok(await rows.nth(3).locator("img").evaluate(async (img) => {
    const pen = Object.assign(document.createElement("canvas"), { width: 96, height: 128 }).getContext("2d");
    await img.decode();
    pen.drawImage(img, 0, 0);
    return Math.min(...pen.getImageData(3, 3, 1, 1).data) > 200;
  }));
  // "Done" waits for the question about a photo just taken, and closes the sheet once it is answered.
  await slow();
  await dialog.locator('[data-collect="photo"]').setInputFiles(await till("three.jpg"));
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await dialog.getByRole("button", { name: "Saving…", exact: true }).waitFor();
  await page.evaluate(() => window.letThrough());
  await crop.waitFor();
  assert.ok(await dialog.isVisible());
  await at.answer(crops);
  await dialog.waitFor({ state: "hidden" });
  await until("the fifth arrives cut out", arrived(5, "cut"));
  // Without a network the one cut out is kept on the phone in the photo's place, and sent from there at the next visit.
  await sheet();
  await page.route("**/api/waiting-receipts", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await dialog.locator('[data-collect="photo"]').setInputFiles(await tillPhoto({ name: "late.jpg" }));
  await at.answer(crops);
  await rows.last().getByText("on this phone", { exact: true }).waitFor();
  await page.reload();
  await page.locator("article h1").waitFor();
  await page.unroute("**/api/waiting-receipts");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await until("the sixth arrives cut out", arrived(6, "cut"));
  // Reloaded before the answer, the page sends the photo as it was taken.
  await sheet();
  await dialog.locator('[data-collect="photo"]').setInputFiles(await till("four.jpg"));
  await crop.waitFor();
  // Another tab that opens meanwhile finds it on the device, and leaves it to this one until then.
  const other = await context.newPage(), posts = [];
  other.on("pageerror", (error) => at.errors.push(error.message));
  context.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/waiting-receipts") && posts.push(r.postDataJSON().ID));
  await other.goto(page.url());
  await other.locator("article h1").waitFor();
  await until("the other tab waits for the answer", () => other.evaluate(async () => (await navigator.locks.query()).pending.some(({ name }) => name.startsWith("bonfire-receipt-"))));
  assert.deepEqual([(await waiting()).length, posts], [6, []], "nothing is sent while it is asked");
  await page.reload();
  await page.locator("article h1").waitFor();
  await until("the seventh arrives as a photo", arrived(7, "photo"));
  assert.deepEqual([(await waiting()).at(-1).Amount, posts.length], [6930, 1]);
  await other.close();
  // The question goes with the sheet it came from, as when the sign-in ends.
  await sheet();
  await dialog.locator('[data-collect="photo"]').setInputFiles(await till("five.jpg"));
  await crop.waitFor();
  await dialog.evaluate((d) => d.close());
  await crop.waitFor({ state: "detached" });
  await until("the eighth arrives as a photo", arrived(8, "photo"));
  // Nobody is asked about a photo whose booking is already being saved.
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Expense with receipt" }).click();
  await at.form.locator("[name=Label]").fill("Bread " + tag);
  await at.form.locator("[name=amount]").fill("4");
  await at.form.locator("[name=Date]").fill(y + "-03-03");
  await slow();
  await at.form.locator("[name=file]").setInputFiles(await till("six.jpg"));
  await at.form.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.getByText("Saving…").first().waitFor();
  await page.evaluate(() => {
    window.asked = 0;
    new MutationObserver((all) => all.forEach(({ addedNodes }) => addedNodes.forEach((n) => (window.asked += n.classList?.contains("receipt-crop") ? 1 : 0)))).observe(document.body, { childList: true });
    window.letThrough();
  });
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await booked("Bread " + tag)).Amount, 400);
  assert.equal(await page.evaluate(() => window.asked), 0);
  assert.deepEqual(at.errors, []);
  await context.close();
}

// What was cut out goes, or nothing does: where the device or the browser fails on it, the whole photo does not take its place.
async function refused() {
  await clear();
  const at = await open(true, "Übersicht"), { page, dialog, crop, rows, says } = at, posting = "**/api/waiting-receipts", last = rows.last();
  const held = () => page.evaluate(() => new Promise((done) => {
    const asked = indexedDB.open("bonfire-receipts");
    asked.onsuccess = () => (asked.result.transaction("files").objectStore("files").count().onsuccess = (e) => (asked.result.close(), done(e.target.result)));
  }));
  const take = async (name) => {
    await dialog.locator('[data-collect="photo"]').setInputFiles(await tillPhoto({ name }));
    await crop.waitFor();
    assert.equal(await held(), 1, "the photo is safe while it is asked");
  };
  const arrives = (n) => until("receipt " + n + " arrives cut out", async () => {
    const list = await waiting();
    return list.length === n && (await sharp(await (await at.context.request.get(base + "/api/waiting-receipts/file?id=" + list.at(-1).ID)).body()).metadata()).width < 1400;
  });
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await says.getByText("Loading…").waitFor({ state: "detached" });
  // Without room for it on the device it is on this page only, and the sheet says so.
  await page.route(posting, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("full.jpg");
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    window.repair = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Invented full storage", "QuotaExceededError");
    };
  });
  await at.answer(crops);
  await last.getByText("not saved yet").waitFor();
  assert.equal(await held(), 0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("heading", { name: "Leave without saving 1 receipt?" }).waitFor();
  await page.locator(".confirm-step").getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.repair());
  await page.unroute(posting);
  await last.getByRole("button", { name: "Try again" }).click();
  await arrives(1);
  // Where the device has no room to note a removal, the photo goes from it all the same.
  const every = "**/api/waiting-receipts{,/change}";
  await page.route(every, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("mistaken.jpg");
  await at.answer(leaves);
  await last.getByText("No network right now.").or(last.getByText("BONFIRE is not answering right now.")).waitFor();
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    window.repair = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Invented full storage", "QuotaExceededError");
    };
  });
  await last.locator("summary").click();
  await last.getByRole("button", { name: "Remove" }).click();
  await page.locator(".confirm-step").getByRole("button", { name: "Remove receipt" }).click();
  await until("its line is gone", async () => (await rows.count()) === 1);
  assert.equal(await held(), 0);
  await page.evaluate(() => window.repair());
  await page.unroute(every);
  // One the browser fails to make ready is asked about once more.
  await take("again.jpg");
  await page.evaluate(() => {
    const { slice } = Blob.prototype;
    Blob.prototype.slice = () => {
      Blob.prototype.slice = slice;
      throw new DOMException("Invented fault", "NotReadableError");
    };
  });
  await at.answer(crops);
  await last.getByText("The receipt could not be cropped. Try again.").waitFor();
  assert.deepEqual([await held(), (await waiting()).length], [0, 1]);
  await last.getByRole("button", { name: "Try again" }).click();
  await at.answer(crops);
  await arrives(2);
  assert.equal(await held(), 0);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

try {
  await collect();
  await book();
  await direct();
  await adjust();
  await unanswered();
  await refused();
} finally {
  await clear();
  await browser.close();
}
console.log("Day and amount are taken from a till receipt's code, and the receipt is cut out of its photo");
