// Receipts photographed now and booked later. A phone sends each photo at once,
// with a note where one helps; what does not arrive says why and is tried
// again. Whoever keeps the books then enters them one after the other, each
// beside its booking's form, as a new booking or for one entered before.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { testPassword } from "./test-password.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 6000, 6900), taken = y + "-05-04";
const year = await call("years", { Name: "Waiting receipts " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const entries = async (at = route) => (await call(at, {})).entries;
const booked = async (label, kind = "expense", at = route) => (await entries(at)).filter((r) => r.Kind === kind && r.Data.Label === label);
// They wait for the whole installation: what an earlier run left goes first.
const waiting = () => call("waiting-receipts");
const clear = async () => {
  for (const { ID } of await waiting()) await call("waiting-receipts/change", { ID, Remove: true });
};
await clear();
const photo = async (background, name = "photo.jpg") => ({ name, mimeType: "image/jpeg", buffer: await sharp({ create: { width: 900, height: 1200, channels: 3, background } }).jpeg().toBuffer() });
const until = async (what, check) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(what);
};
const tag = randomUUID().slice(0, 8), writer = "Books" + tag, reader = "Reads" + tag, password = "Keeps the books of " + tag;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
async function open(phone, account, where = "Journal") {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage(), errors = [], cameras = [], dialog = page.locator("#entry-dialog"), form = dialog.locator("#record"), ask = page.locator(".confirm-step");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("filechooser", (chooser) => cameras.push(chooser));
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const go = async (to, event = ledger.ID) => {
    await page.goto("about:blank");
    await page.goto(base + "/#" + encodeURIComponent(to) + "/" + year.ID + "/" + event);
    await page.locator("article h1").waitFor();
    await settled();
  };
  await go(where);
  return {
    context, page, errors, cameras, dialog, form, ask, go, settled,
    rows: dialog.locator("[data-collected]"),
    says: dialog.locator(".collected [role=status] strong"),
    press: (name) => dialog.getByRole("button", { name, exact: true }).click(),
    counted: dialog.locator(".check-count"),
    done: page.locator("#confirmation"),
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await dialog.evaluate((d) => document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth), what + " is wider than the screen");
    },
  };
}

// The phone: one photo after the other, each saved at once.
async function collect() {
  const at = await open(true, admin, "Übersicht"), { page, dialog, rows, ask, says, cameras } = at;
  assert.equal(await page.locator('.task[data-act="bookReceipts"]').count(), 0, "nothing waits yet");
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await until("the camera opens at once", () => cameras.length === 1);
  assert.equal(await cameras[0].element().getAttribute("capture"), "environment");
  assert.equal(await says.textContent(), "No receipt is waiting");
  await cameras[0].setFiles(await photo("#ffffff"));
  await dialog.locator('[data-collect="photo"]').setInputFiles(await photo("#eeeeee"));
  await dialog.locator('[data-collect="photo"]').setInputFiles(await photo("#dddddd"));
  await says.getByText("3 receipts are waiting for their booking").waitFor();
  const kept = await waiting();
  assert.deepEqual(kept.map((r) => [r.Name, r.By, r.Note, !!r.Preview]), Array(3).fill(["photo.jpg", "leitung", "", true]));
  assert.match(await rows.first().textContent(), /Receipt 1\s*today, \d\d:\d\d/);
  // A note is saved as its field is left, or with the phone's Enter key.
  await dialog.getByLabel("Note on receipt 1").fill(" Fuel for the pump ");
  await page.keyboard.press("Enter");
  await until("the first note is saved", async () => (await waiting())[0].Note === "Fuel for the pump");
  // One typed while the one before is still on its way follows it.
  const changing = "**/api/waiting-receipts/change", second = dialog.getByLabel("Note on receipt 2");
  // Lets what is asked from there on wait, until it is told to go on.
  const slow = async (what = changing) => {
    let goOn = null;
    const held = new Promise((done) => (goOn = done));
    await page.route(what, async (r) => {
      await held;
      await r.continue();
    });
    return goOn;
  };
  let goOn = await slow();
  await second.fill("Tape");
  await Promise.all([page.waitForRequest(changing), page.keyboard.press("Enter")]);
  await second.fill("Rope");
  await dialog.getByLabel("Note on receipt 3").focus();
  goOn();
  await until("both notes are saved", async () => (await waiting()).map((r) => r.Note).join() === "Fuel for the pump,Rope,");
  await page.unroute(changing);
  await at.fits("phone collecting");

  // One photographed by mistake is removed, once asked.
  const menu = (n) => dialog.locator('summary[aria-label="More for receipt ' + n + '"]');
  await menu(3).click();
  await rows.nth(2).getByRole("button", { name: "Remove" }).click();
  await ask.getByRole("button", { name: "Remove receipt" }).click();
  await says.getByText("2 receipts are waiting for their booking").waitFor();
  assert.deepEqual((await waiting()).map((r) => r.ID), kept.slice(0, 2).map((r) => r.ID));
  assert.ok(await menu(2).evaluate((node) => node === document.activeElement), "the focus stays in the list");

  // Without a connection the photo stays here and says so; leaving asks.
  const sending = "**/api/waiting-receipts", take = async (background) => dialog.locator('[data-collect="photo"]').setInputFiles(await photo(background));
  await page.route(sending, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("#cccccc");
  await rows.nth(2).locator(".collected-why").getByText("The server cannot be reached", { exact: false }).waitFor();
  assert.match(await rows.nth(2).textContent(), /not saved yet/);
  await dialog.getByLabel("Note on receipt 3").fill("Nails");
  await at.press("Done");
  await ask.getByRole("heading", { name: "Leave without saving 1 receipt?" }).waitFor();
  await ask.getByRole("button", { name: "Cancel" }).click();
  // An answer that is lost on its way: the photo has arrived, and once more changes nothing.
  await page.unroute(sending);
  const losing = async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await r.fetch();
    await r.abort();
  };
  await page.route(sending, losing);
  await rows.nth(2).getByRole("button", { name: "Try again" }).click();
  await until("the photo has arrived", async () => (await waiting()).length === 3);
  await rows.nth(2).getByRole("button", { name: "Try again" }).waitFor();
  await page.unroute(sending);
  await rows.nth(2).getByRole("button", { name: "Try again" }).click();
  await says.getByText("3 receipts are waiting for their booking").waitFor();
  await until("its note follows", async () => (await waiting())[2].Note === "Nails");
  assert.equal((await waiting()).length, 3, "it is kept once");
  // Removed instead, it is removed there as well; asked for twice, no other one goes along.
  await page.route(sending, losing);
  await take("#abcdef");
  await rows.nth(3).getByRole("button", { name: "Try again" }).waitFor();
  await page.unroute(sending);
  assert.equal((await waiting()).length, 4);
  let answers = 0;
  page.on("response", (r) => (answers += r.url().endsWith("/waiting-receipts/change") ? 1 : 0));
  goOn = await slow();
  for (let i = 0; i < 2; i++) {
    await menu(4).click();
    await rows.nth(3).getByRole("button", { name: "Remove" }).click();
    await ask.getByRole("button", { name: "Remove receipt" }).click();
  }
  goOn();
  await until("both are answered", () => answers === 2);
  // Time enough for the second one to take another line along.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  await page.unroute(changing);
  assert.deepEqual([await rows.count(), (await waiting()).map((r) => r.Note)], [3, ["Fuel for the pump", "Rope", "Nails"]]);
  // One that somebody booked or removed before it is sent again says so, and is no longer among those that wait.
  await page.route(sending, losing);
  await take("#fedccc");
  await rows.nth(3).getByRole("button", { name: "Try again" }).waitFor();
  await page.unroute(sending);
  await call("waiting-receipts/change", { ID: (await waiting())[3].ID, Remove: true });
  await rows.nth(3).getByRole("button", { name: "Try again" }).click();
  await rows.nth(3).getByText("This receipt is no longer waiting: someone booked or removed it.").waitFor();
  assert.deepEqual([await says.textContent(), (await waiting()).length, await rows.nth(3).getByRole("button", { name: "Try again" }).count()], ["3 receipts are waiting for their booking", 3, 0]);
  assert.notEqual(await rows.nth(3).locator('[data-collect="one"]').getAttribute("hidden"), null, "there is nothing to book");
  await menu(4).click();
  await rows.nth(3).getByRole("button", { name: "Remove" }).click();
  await ask.getByRole("button", { name: "Remove receipt" }).click();
  await until("its line is gone", async () => (await rows.count()) === 3);
  // From the yes on a photo is not sent any more, even with its turn coming up meanwhile.
  // A removal that failed is asked for once more, not turned into a saving.
  const sent = [], noting = (r) => void (r.method() === "POST" && r.url().endsWith("/waiting-receipts") && sent.push(r.postDataJSON().ID));
  page.on("request", noting);
  const away = async (n) => {
    await menu(n).click();
    await rows.nth(n - 1).getByRole("button", { name: "Remove" }).click();
    await ask.getByRole("button", { name: "Remove receipt" }).click();
  };
  await page.route(sending, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("#fedcba");
  const retry = rows.nth(3).getByRole("button", { name: "Try again" });
  await retry.waitFor();
  await page.unroute(sending);
  const arrives = await slow(sending);
  await take("#fedcbb");
  await rows.nth(4).getByText("is being saved…").waitFor();
  await retry.click();
  await until("it waits for its turn", async () => (await retry.count()) === 0);
  let fail = null;
  const failing = new Promise((done) => (fail = done));
  await page.route(changing, async (r) => {
    await failing;
    await r.abort();
  });
  await away(4);
  arrives();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  fail();
  await rows.nth(3).locator(".collected-why").getByText("The server cannot be reached", { exact: false }).waitFor();
  assert.equal(await retry.count(), 0);
  await page.unroute(changing);
  await page.unroute(sending);
  await away(4);
  await until("it is gone from the list", async () => (await rows.count()) === 4);
  page.off("request", noting);
  assert.deepEqual([sent.length, new Set(sent).size, (await waiting()).at(-1).ID], [2, 2, sent[1]]);
  await away(4);
  await says.getByText("3 receipts are waiting for their booking").waitFor();

  // What is no receipt is refused with the reason, and no further try is offered.
  const whole = await photo("#cccccc", "broken.jpg");
  await dialog.locator('[data-collect="files"]').setInputFiles([
    { ...whole, buffer: whole.buffer.subarray(0, 60) },
    { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("no document") },
  ]);
  await rows.nth(3).getByText("This photo cannot be read. Take it again or choose another file.").waitFor();
  await rows.nth(4).getByText("Attach a PDF, JPEG or PNG file of up to 4 MiB.").waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Try again" }).count(), 0);
  for (let i = 0; i < 2; i++) {
    await menu(4).click();
    await rows.nth(3).getByRole("button", { name: "Remove" }).click();
    await ask.getByRole("button", { name: "Remove receipt" }).click();
    await until("it is gone from the list", async () => (await rows.count()) === 4 - i);
  }

  // A photo taken just as the sign-in ended is kept for the next one, which does not open the camera.
  const signIn = async () => {
    await page.locator("#login [name=user]").waitFor();
    await page.locator("#login [name=user]").fill("leitung");
    await page.locator("#login [name=pass]").fill(testPassword());
    await page.locator("#login button:not([type=button])").click();
  };
  await at.context.clearCookies();
  await take("#bbbbbb");
  await signIn();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  // One that had arrived by then is found there, with the note somebody else gave it, and is
  // none of the sheet's any more: once it is removed on another device, the next sheet does not show it.
  await page.route(sending, losing);
  await take("#999999");
  await rows.nth(4).getByRole("button", { name: "Try again" }).waitFor();
  await page.unroute(sending);
  await at.context.clearCookies();
  await rows.nth(4).getByRole("button", { name: "Try again" }).click();
  await page.locator("#login [name=user]").waitFor();
  await call("waiting-receipts/change", { ID: (await waiting())[4].ID, Note: "Paint for the gate" });
  await signIn();
  await says.getByText("5 receipts are waiting for their booking").waitFor();
  assert.equal(cameras.length, 1);
  assert.equal(await dialog.getByLabel("Note on receipt 5").inputValue(), "Paint for the gate");
  await at.press("Done");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await waiting())[4].Note, "Paint for the gate");
  await call("waiting-receipts/change", { ID: (await waiting())[4].ID, Remove: true });
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  assert.equal(await rows.count(), 4);
  // A note saved while the list was still on its way is the newer one.
  const listLate = async () => {
    let arrive, read;
    const late = new Promise((done) => (arrive = done)), asked = new Promise((done) => (read = done));
    await page.route(sending, async (r) => {
      const response = await r.fetch();
      read();
      await late;
      await r.fulfill({ response });
    });
    return { asked, arrive };
  };
  await at.context.clearCookies();
  await dialog.getByLabel("Note on receipt 4").fill("Varnish");
  await page.keyboard.press("Enter");
  await page.locator("#login [name=user]").waitFor();
  let list = await listLate();
  await signIn();
  await list.asked;
  await rows.first().locator("input").fill("Varnish and brushes");
  await Promise.all([page.waitForResponse(changing), page.keyboard.press("Enter")]);
  assert.equal((await waiting())[3].Note, "Varnish and brushes");
  list.arrive();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  await page.unroute(sending);
  assert.equal(await dialog.getByLabel("Note on receipt 4").inputValue(), "Varnish and brushes");
  // One removed while the list was still on its way does not come back with it.
  await page.route(sending, losing);
  await take("#888888");
  await rows.nth(4).getByRole("button", { name: "Try again" }).waitFor();
  await page.unroute(sending);
  await at.context.clearCookies();
  await rows.nth(4).getByRole("button", { name: "Try again" }).click();
  list = await listLate();
  await signIn();
  await list.asked;
  await menu(1).click();
  await rows.first().getByRole("button", { name: "Remove" }).click();
  await ask.getByRole("button", { name: "Remove receipt" }).click();
  await until("it is gone from the list", async () => (await rows.count()) === 0);
  list.arrive();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  await page.unroute(sending);
  assert.deepEqual([await rows.count(), (await waiting()).length], [4, 4]);
  // Leaving waits for what is on its way. A double click asks nothing, and who stays rather than
  // lose it still leaves once it is saved.
  goOn = await slow(sending);
  await take("#777777");
  const saving = dialog.getByRole("button", { name: "Saving…", exact: true });
  await dialog.getByRole("button", { name: "Done", exact: true }).dblclick();
  await saving.waitFor();
  assert.equal(await ask.isVisible(), false);
  await saving.click();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await saving.waitFor();
  goOn();
  await dialog.waitFor({ state: "hidden" });
  await page.unroute(sending);
  const all = await waiting();
  assert.equal(all.length, 5);
  await call("waiting-receipts/change", { ID: all[4].ID, Remove: true });
  await at.go("Übersicht");
  assert.match(await page.locator('.task[data-act="bookReceipts"]').textContent(), /Receipts to book\s*4 are waiting/);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// The computer, with another account: each beside its form, in the order taken.
async function book() {
  const at = await open(false, basic(writer, password)), { page, dialog, form, ask, counted } = at;
  // As taken on a day of this year; the server's own clock is long before it.
  await page.route("**/api/waiting-receipts", async (r) => {
    if (r.request().method() !== "GET") return r.continue();
    const answer = await r.fetch();
    await r.fulfill({ response: answer, json: (await answer.json()).map((one) => ({ ...one, At: taken + "T16:05:00Z" })) });
  });
  const list = await waiting(), content = Buffer.from(await (await at.context.request.get(base + "/api/waiting-receipts/file?id=" + list[0].ID)).body());
  const type = dialog.locator("[name=type]"), fields = (label, amount) => form.locator("[name=Label]").fill(label).then(() => form.locator("[name=amount]").fill(amount));
  await page.getByRole("button", { name: "Book receipts (4)" }).click();
  await dialog.getByRole("heading", { name: "Book receipts" }).waitFor();
  assert.equal(await counted.textContent(), "Receipt 1 of 4");
  await dialog.locator(".receipt-pages canvas, .receipt-pages img").first().waitFor();
  assert.equal(await form.locator("[name=Label]").inputValue(), "Fuel for the pump", "the note is the first wording");
  assert.equal(await form.locator("[name=Date]").inputValue(), taken, "the day it was taken");
  assert.equal(await dialog.locator(".taken-line").textContent(), "Photographed by leitung on 04/05/" + y + ", 18:05 · Note: Fuel for the pump");
  await at.fits("computer booking");
  // What was typed is still there on the way back from the bookings.
  await type.selectOption("income");
  await form.locator("[name=amount]").fill("12,50");
  await form.locator("details.record-extra > summary").click();
  await form.getByLabel("Receipt reference").fill("R-17");
  await at.press("Add to a booking");
  assert.equal(await type.inputValue(), "attachment");
  await dialog.locator("[data-pick-search]").waitFor();
  await at.press("New booking");
  assert.equal(await type.inputValue(), "income");
  assert.deepEqual(await Promise.all(["Label", "amount", "Reference"].map((name) => form.locator("[name=" + name + "]").inputValue())), ["Fuel for the pump", "12,50", "R-17"]);
  await type.selectOption("expense");
  await fields("Fuel " + tag, "48,20");
  const sent = page.waitForRequest((r) => r.url().includes("/api/online?") && r.postDataJSON()?.Ops?.length);
  await at.press("Save and next receipt");
  assert.deepEqual((await sent).postDataJSON().Ops.map((o) => [o.Kind, !!o.Waiting, !!o.Data.File]), [["expense", false, false], ["attachment", true, false]], "the file is on the server already");
  await counted.getByText("Receipt 2 of 4").waitFor();
  const [fuel] = await booked("Fuel " + tag), paper = (await entries()).find((r) => r.Kind === "attachment" && r.Data.Reference === fuel.ID);
  assert.deepEqual([fuel.Data.Amount, fuel.Data.Date, paper.ID, paper.Data.Filename, paper.Data.Label], [4820, taken, list[0].ID, "photo.jpg", "Fuel " + tag]);
  const evidence = await at.context.request.get(base + "/api/booking-evidence?" + new URLSearchParams({ event: ledger.ID, booking: fuel.ID, file: paper.ID }));
  assert.ok(content.equals(await evidence.body()), "the receipt is kept as it was photographed");
  assert.equal((await waiting()).length, 3);

  // Later: without a question where nothing was typed.
  assert.equal(await form.locator("[name=Label]").inputValue(), "Rope");
  await at.press("Add to a booking");
  await at.press("New booking");
  await at.press("Later");
  await counted.getByText("Receipt 3 of 4").waitFor();
  await form.locator("[name=amount]").fill("3,00");
  await at.press("Later");
  await ask.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await form.locator("[name=amount]").inputValue(), "3,00");
  await at.press("Later");
  await ask.getByRole("button", { name: "Leave for later" }).click();
  await counted.getByText("Receipt 4 of 4").waitFor();

  // The last one is a second receipt of the first booking.
  await at.press("Add to a booking");
  await dialog.locator("[data-pick-search]").fill("Fuel " + tag);
  await at.press("Save");
  await at.done.getByText("2 receipts are still waiting for their booking.").waitFor();
  assert.deepEqual((await entries()).filter((r) => r.Kind === "attachment" && r.Data.Reference === fuel.ID).map((r) => [r.ID, r.Data.Label, r.Data.Date]).sort(), [list[0].ID, list[3].ID].map((id) => [id, "Fuel " + tag, taken]).sort());
  await page.locator('[data-booking-detail="' + fuel.ID + '"]').click();
  assert.equal(await dialog.getByRole("link", { name: "Open receipt" }).count(), 2);
  await page.keyboard.press("Escape");

  // Someone else was faster: nothing is booked twice, and what was typed stays.
  await page.getByRole("button", { name: "Book receipts (2)" }).click();
  await counted.getByText("Receipt 1 of 2").waitFor();
  await fields("Rope " + tag, "9,90");
  const [rope] = await waiting();
  await call(route, { Ops: [{ ID: randomUUID(), Kind: "attachment", Target: rope.ID, Base: 0, Waiting: true, Data: { Label: "Rope", Date: taken, Reference: fuel.ID } }] });
  await at.press("Save and next receipt");
  await dialog.getByRole("alert").getByText("This receipt is no longer waiting: someone booked or removed it.").waitFor();
  assert.equal((await booked("Rope " + tag)).length, 0);
  assert.equal(await form.locator("[name=amount]").inputValue(), "9,90");
  await at.press("Later");
  await ask.getByRole("button", { name: "Leave for later" }).click();
  await counted.getByText("Receipt 2 of 2").waitFor();

  // An entry the page's reload interrupted comes back beside its receipt.
  const typed = () => Promise.all(["Label", "amount", "Reference"].map((name) => form.locator("[name=" + name + "]").inputValue()));
  const resumed = async () => {
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await counted.getByText("Receipt 1 of 1").waitFor();
    await dialog.locator(".receipt-pages canvas, .receipt-pages img").first().waitFor();
  };
  await fields("Nails " + tag, "4,40");
  await form.locator("details.record-extra > summary").click();
  await form.getByLabel("Receipt reference").fill("R-18");
  await resumed();
  assert.deepEqual(await typed(), ["Nails " + tag, "4,40", "R-18"]);
  // So does one on its way to a booking entered before, with what was typed for a new one.
  await at.press("Add to a booking");
  assert.equal(await form.locator("[name=Reference]").count(), 1, "one booking to choose");
  await at.press("New booking");
  assert.deepEqual(await typed(), ["Nails " + tag, "4,40", "R-18"]);
  await at.press("Add to a booking");
  await dialog.locator("[data-pick-search]").fill("Fuel " + tag);
  await resumed();
  assert.equal(await form.locator("[name=Reference]:checked").inputValue(), fuel.ID);
  await at.press("New booking");
  assert.deepEqual(await typed(), ["Nails " + tag, "4,40", "R-18"]);
  // Closed by mistake, it is brought back the same way.
  await dialog.locator(".entry-close").click();
  await page.locator('#discarded [data-act="bringBack"]').click();
  await counted.getByText("Receipt 1 of 1").waitFor();
  await at.press("Save");
  await at.done.getByText("All receipts are booked.").waitFor();
  assert.equal((await booked("Nails " + tag)).length, 1);
  assert.equal(await page.locator('[data-act="bookReceipts"]').count(), 0);
  assert.deepEqual([await waiting(), at.errors], [[], []]);
  await at.context.close();
}

// Files from a computer, booked in an event on a phone; closing names what waits.
async function elsewhere() {
  const desk = await open(false, admin);
  await listAction(desk.page, "collectReceipts");
  await desk.dialog.getByRole("heading", { name: "Add receipts for later" }).waitFor();
  assert.equal(await desk.dialog.locator(".take-photo").isVisible(), false, "a computer has no camera to hold");
  await desk.dialog.locator('[data-collect="files"]').setInputFiles([{ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%invented\n") }, await photo("#aaaaaa", "slip.jpg")]);
  await desk.says.getByText("2 receipts are waiting for their booking").waitFor();
  assert.deepEqual((await waiting()).map((r) => [r.Name, !!r.Preview]), [["invoice.pdf", false], ["slip.jpg", true]]);
  await desk.fits("computer collecting");
  // The second one alone, from its line.
  await desk.dialog.locator('summary[aria-label="More for receipt 2"]').click();
  await desk.rows.nth(1).getByRole("button", { name: "Book now" }).click();
  await desk.counted.getByText("Receipt 2 of 2").waitFor();
  await desk.dialog.locator(".entry-close").click();
  await desk.dialog.waitFor({ state: "hidden" });
  await desk.go("Perioden");
  await desk.page.getByRole("button", { name: "Close fiscal year" }).first().click();
  await desk.page.locator("dialog[open]").getByText("2 receipts are waiting for their booking").waitFor();
  assert.deepEqual(desk.errors, []);
  await desk.context.close();

  const event = await call("events", { Name: "Summer fair " + tag, Starts: y + "-05-01", Ends: y + "-05-09", Year: year.ID, Accounts: false }), at = "online?event=" + event.ID;
  const phone = await open(true, admin, "Übersicht");
  await phone.go("Zahlungen", event.ID);
  await listAction(phone.page, "bookReceipts");
  await phone.counted.getByText("Receipt 1 of 2").waitFor();
  assert.ok(await phone.dialog.locator("#entry-title").evaluate((node) => node === document.activeElement), "no keyboard covers the receipt");
  const receipt = await phone.dialog.locator(".receipt-pages").boundingBox(), entry = await phone.form.boundingBox();
  assert.ok(receipt.y + receipt.height <= entry.y, "the receipt is above the form");
  await phone.fits("phone booking");
  for (const [label, name] of [["Drinks", "Save and next receipt"], ["Ice", "Save"]]) {
    await phone.form.locator("[name=Label]").fill(label + " " + tag);
    await phone.form.locator("[name=amount]").fill("20");
    await phone.press(name);
    if (label === "Drinks") await phone.counted.getByText("Receipt 2 of 2").waitFor();
  }
  await phone.done.getByText("All receipts are booked.").waitFor();
  assert.deepEqual([(await booked("Drinks " + tag, "expense", at)).length, (await booked("Ice " + tag, "expense", at)).length], [1, 1]);
  assert.deepEqual(phone.errors, []);
  await phone.context.close();
}

// Who only reads neither sees nor gets them.
async function reading() {
  const { ID } = (await call("waiting-receipts", { ID: randomUUID(), Name: "one.pdf", File: Buffer.from("%PDF-1.4\n%invented\n").toString("base64") })) && (await waiting())[0];
  const at = await open(false, basic(reader, password)), theirs = await onlineClient(basic(reader, password));
  await at.page.locator(".list-actions").waitFor();
  assert.equal(await at.page.locator('[data-act="bookReceipts"], [data-act="collectReceipts"]').count(), 0);
  await theirs("waiting-receipts", undefined, 403);
  await theirs("waiting-receipts/file?id=" + ID, undefined, 403);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

try {
  await collect();
  await book();
  await elsewhere();
  await reading();
} finally {
  await clear();
  await browser.close();
}
console.log("Receipts are collected on the phone and booked one after the other");
