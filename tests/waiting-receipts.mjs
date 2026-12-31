// Receipts photographed now and booked later. A phone sends each photo at once,
// with a note where one helps; without a network it keeps them, also while
// BONFIRE is closed, and sends them once it is open with one. Whoever keeps the
// books then enters them one after the other, each beside its booking's form,
// as a new booking or for one entered before.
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
const device = (phone) => browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone });
async function open(phone, account, where = "Journal", context = null) {
  context ??= await device(phone);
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
    // As when the network is back, without waiting for the next try.
    again: () => page.evaluate(() => void dispatchEvent(new Event("online"))),
    // What this browser holds until the server has it.
    onDevice: () => page.evaluate(async () => (await indexedDB.databases()).some(({ name }) => name === "bonfire-receipts") && new Promise((done, failed) => {
      const asked = indexedDB.open("bonfire-receipts");
      asked.onerror = () => failed(asked.error);
      asked.onsuccess = () => {
        const all = asked.result.transaction(["receipts", "files"]), names = all.objectStore("receipts").getAllKeys(), files = all.objectStore("files").getAllKeys();
        all.oncomplete = () => {
          asked.result.close();
          done([...new Set([...names.result, ...files.result])]);
        };
      };
    })),
    // Their notes, in the order of the alphabet.
    notes: () => page.evaluate(() => new Promise((done) => {
      const asked = indexedDB.open("bonfire-receipts");
      asked.onsuccess = () => {
        const all = asked.result.transaction("receipts").objectStore("receipts").getAll();
        all.onsuccess = () => {
          asked.result.close();
          done(all.result.map((r) => r.Note).sort());
        };
      };
    })),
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
  await says.getByText("No receipt is waiting", { exact: true }).waitFor();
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

  // While the server does not answer, the photo stays on this phone and says so.
  const sending = "**/api/waiting-receipts", take = async (background) => dialog.locator('[data-collect="photo"]').setInputFiles(await photo(background));
  const unanswered = (n) => rows.nth(n - 1).locator(".collected-why").getByText("BONFIRE is not answering right now.").waitFor(), online = () => at.again();
  await page.route(sending, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("#cccccc");
  await unanswered(3);
  assert.match(await rows.nth(2).textContent(), /on this phone/);
  assert.equal(await dialog.locator(".collected [role=status]").textContent(), "3 receipts are waiting for their booking2 are saved, 1 is still on this phone.");
  await dialog.getByLabel("Note on receipt 3").fill("Nails");
  await page.keyboard.press("Enter");
  await at.fits("phone without an answer");
  // An answer that is lost on its way: the photo has arrived, and once more changes nothing.
  await page.unroute(sending);
  const losing = async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await r.fetch();
    await r.abort();
  };
  await page.route(sending, losing);
  await online();
  await until("the photo has arrived", async () => (await waiting()).length === 3);
  await page.unroute(sending);
  await online();
  await rows.nth(2).getByText("Was without a network, now sent.").waitFor();
  await until("its note follows", async () => (await waiting())[2].Note === "Nails");
  assert.equal((await waiting()).length, 3, "it is kept once");
  // Asked for twice, a removal takes no other one along.
  await take("#abcdee");
  await says.getByText("4 receipts are waiting for their booking").waitFor();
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
  // One whose answer was lost is removed there as well. That is noted first, so it stays gone though BONFIRE is closed at once.
  const away = async (n) => {
    await menu(n).click();
    await rows.nth(n - 1).getByRole("button", { name: "Remove" }).click();
    await ask.getByRole("button", { name: "Remove receipt" }).click();
  };
  const reopen = async () => {
    await page.locator('#tabbar [data-act="quickRecord"]').click();
    await page.getByRole("button", { name: "Photograph receipts" }).click();
    await says.getByText("3 receipts are waiting for their booking").waitFor();
  };
  const cleared = (how) => until(how, async () => (await waiting()).length === 3 && !(await at.onDevice()).length);
  await page.route(sending, losing);
  await take("#abcdef");
  await unanswered(4);
  assert.equal((await waiting()).length, 4);
  await slow();
  await away(4);
  await until("it is gone from the list", async () => (await rows.count()) === 3);
  await page.goto("about:blank");
  await page.unroute(sending);
  await page.unroute(changing);
  await at.go("Übersicht");
  await cleared("the server is told at the next opening");
  await reopen();
  // Nor is it forgotten where the list is left while the photo is still on its way.
  let lose = null;
  const lost = new Promise((done) => (lose = done));
  await page.route(sending, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    await r.fetch();
    await lost;
    await r.abort();
  });
  await take("#abcdea");
  await rows.nth(3).getByText("is being saved…").waitFor();
  await away(4);
  await at.press("Done");
  await dialog.waitFor({ state: "hidden" });
  await until("the photo has arrived", async () => (await waiting()).length === 4);
  lose();
  await cleared("it is removed behind the page");
  await page.unroute(sending);
  await reopen();
  // One that somebody booked or removed before it is sent again says so, and is no longer among those that wait.
  await page.route(sending, losing);
  await take("#fedccc");
  await unanswered(4);
  await call("waiting-receipts/change", { ID: (await waiting())[3].ID, Remove: true });
  await page.unroute(sending);
  await online();
  await rows.nth(3).getByText("This receipt is no longer waiting: someone booked or removed it.").waitFor();
  assert.deepEqual([await says.textContent(), (await waiting()).length, await rows.nth(3).getByRole("button", { name: "Try again" }).count()], ["3 receipts are waiting for their booking", 3, 0]);
  assert.notEqual(await rows.nth(3).locator('[data-collect="one"]').getAttribute("hidden"), null, "there is nothing to book");
  await menu(4).click();
  await rows.nth(3).getByRole("button", { name: "Remove" }).click();
  await ask.getByRole("button", { name: "Remove receipt" }).click();
  await until("its line is gone", async () => (await rows.count()) === 3);
  // From the yes on a photo is not sent any more, even with its turn coming up meanwhile.
  const sent = [], noting = (r) => void (r.method() === "POST" && r.url().endsWith("/waiting-receipts") && sent.push(r.postDataJSON().ID));
  page.on("request", noting);
  const arrives = await slow(sending);
  await take("#fedcba");
  await take("#fedcbb");
  await rows.nth(4).getByText("is being saved…").waitFor();
  await away(5);
  await until("it is gone from the list", async () => (await rows.count()) === 4);
  arrives();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  await page.unroute(sending);
  page.off("request", noting);
  assert.deepEqual([sent, (await waiting()).length], [[(await waiting()).at(-1).ID], 4]);
  // A saved one is there for everybody until the server removes it: a removal without an answer is asked for once more.
  await page.route(changing, (r) => r.abort());
  await away(4);
  await rows.nth(3).locator(".collected-why").getByText("The server cannot be reached", { exact: false }).waitFor();
  assert.equal(await rows.nth(3).getByRole("button", { name: "Try again" }).count(), 0);
  await page.unroute(changing);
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
  // Nor does a note put the name of one on the phone.
  await dialog.getByLabel("Note on receipt 5").fill("Notes");
  await page.keyboard.press("Enter");
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  assert.deepEqual([await at.onDevice(), await rows.nth(4).getByText("on this phone").count()], [[], 0]);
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
  const opened = cameras.length;
  await at.context.clearCookies();
  await take("#bbbbbb");
  await signIn();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  // One that had arrived by then is found there, with the note somebody else gave it, and is
  // none of the sheet's any more: once it is removed on another device, the next sheet does not show it.
  await page.route(sending, losing);
  await take("#999999");
  await unanswered(5);
  await page.unroute(sending);
  await at.context.clearCookies();
  await online();
  await page.locator("#login [name=user]").waitFor();
  await call("waiting-receipts/change", { ID: (await waiting())[4].ID, Note: "Paint for the gate" });
  await signIn();
  await says.getByText("5 receipts are waiting for their booking").waitFor();
  assert.equal(cameras.length, opened);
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
      if (r.request().method() !== "GET") return r.continue();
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
  await page.keyboard.press("Enter");
  await until("the later note is saved", async () => (await waiting())[3].Note === "Varnish and brushes");
  list.arrive();
  await says.getByText("4 receipts are waiting for their booking").waitFor();
  await page.unroute(sending);
  assert.equal(await dialog.getByLabel("Note on receipt 4").inputValue(), "Varnish and brushes");
  // One removed while the list was still on its way does not come back with it.
  await page.route(sending, losing);
  await take("#888888");
  await unanswered(5);
  await page.unroute(sending);
  await at.context.clearCookies();
  await online();
  await page.locator("#login [name=user]").waitFor();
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
  // Leaving need not wait for what is on its way: it is on the phone, and arrives behind the page.
  goOn = await slow(sending);
  await take("#777777");
  await until("it is on the phone", async () => (await at.onDevice()).length === 1);
  await at.press("Done");
  await dialog.waitFor({ state: "hidden" });
  goOn();
  await until("the page behind counts it", async () => /(?:^|\D)5\D/.test(await page.locator('main [data-act="bookReceipts"]').first().textContent()));
  await page.unroute(sending);
  assert.deepEqual(await at.onDevice(), []);
  // With its answer lost each time, the list still shows that a photo has arrived: the phone then keeps no copy, and a note typed meanwhile follows.
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await says.getByText("5 receipts are waiting for their booking").waitFor();
  await page.route(sending, losing);
  await take("#666666");
  await unanswered(6);
  await dialog.getByLabel("Note on receipt 6").fill("Grease");
  await page.keyboard.press("Enter");
  await at.press("Done");
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await at.onDevice()).length, 1);
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await says.getByText("6 receipts are waiting for their booking").waitFor();
  await until("the phone keeps no copy", async () => !(await at.onDevice()).length);
  assert.equal((await waiting())[5].Note, "Grease");
  await at.press("Done");
  await dialog.waitFor({ state: "hidden" });
  await page.unroute(sending);
  const all = await waiting();
  assert.equal(all.length, 6);
  for (const { ID } of all.slice(4)) await call("waiting-receipts/change", { ID, Remove: true });
  await at.go("Übersicht");
  assert.match(await page.locator('.task[data-act="bookReceipts"]').textContent(), /4 receipts are waiting for their booking\s*Day and amount are still to be entered/);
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

// Without a network nothing is lost. The phone keeps the photos while BONFIRE is closed, for the account that took them,
// and sends them once BONFIRE is open with a network.
async function offline() {
  await clear();
  const mine = basic(writer, password), context = await device(true);
  let at = await open(true, mine, "Übersicht", context);
  const collecting = async (tab = at) => {
    await tab.page.locator('#tabbar [data-act="quickRecord"]').click();
    await tab.page.getByRole("button", { name: "Photograph receipts" }).click();
    await tab.says.getByText("Loading…").waitFor({ state: "detached" });
  };
  const take = async (background) => at.dialog.locator('[data-collect="photo"]').setInputFiles(await photo(background)), why = (n) => at.rows.nth(n - 1).locator(".collected-why");
  const away = async (n) => {
    await at.dialog.locator('summary[aria-label="More for receipt ' + n + '"]').click();
    await at.rows.nth(n - 1).getByRole("button", { name: "Remove" }).click();
    await at.ask.getByRole("button", { name: "Remove receipt" }).click();
  };
  const unsent = () => at.page.locator('.task[data-act="collectReceipts"]');
  await collecting();
  await context.setOffline(true);
  await take("#cccccc");
  await why(1).getByText("No network right now. The receipt stays on this phone, even if you close BONFIRE. It is sent by itself as soon as BONFIRE is open with a network.").waitFor();
  await take("#dddddd");
  // Said once for all of them, below the last.
  await why(2).getByText("No network right now. The receipts stay on this phone, even if you close BONFIRE. They are sent by themselves as soon as BONFIRE is open with a network.").waitFor();
  assert.equal(await why(1).textContent(), "");
  assert.equal(await at.dialog.locator(".collected [role=status]").textContent(), "2 receipts are waiting for their booking2 are still on this phone.");
  await at.fits("phone without a network");
  await at.dialog.getByLabel("Note on receipt 2").fill("Nails");
  await at.page.keyboard.press("Enter");
  // One taken by mistake goes without the server.
  await take("#eeeeee");
  await why(3).getByText("No network right now.").waitFor();
  await away(3);
  await until("its line is gone", async () => (await at.rows.count()) === 2);
  // Leaving asks nothing, and the overview says what is still here.
  await at.press("Done");
  await at.dialog.waitFor({ state: "hidden" });
  await unsent().getByText("2 are still on this phone").waitFor();
  const closed = Date.now();
  await at.page.close();
  await context.setOffline(false);
  // Another account on this phone neither sees nor sends them.
  at = await open(true, admin, "Übersicht", context);
  await collecting();
  assert.deepEqual([await at.says.textContent(), await at.rows.count(), (await waiting()).length], ["No receipt is waiting", 0, 0]);
  await at.press("Done");
  assert.equal(await unsent().count(), 0);
  assert.equal((await at.onDevice()).length, 3, "the photos, and the name of the one removed");
  await at.page.close();
  at = await open(true, mine, "Übersicht", context);
  await at.done.getByText("2 receipts that were still on this phone are saved now.").waitFor();
  await at.page.locator('.task[data-act="bookReceipts"]').getByText("2 receipts are waiting for their booking").waitFor();
  assert.equal(await unsent().count(), 0);
  assert.deepEqual((await waiting()).map((r) => [r.Note, new Date(r.At).getTime() < closed]), [["", true], ["Nails", true]], "taken when they were photographed");
  assert.deepEqual(await at.onDevice(), []);
  await collecting();
  for (const n of [1, 2]) await why(n).getByText("Was without a network, now sent.").waitFor();
  assert.match(await at.rows.first().textContent(), /Receipt 1\s*today, \d\d:\d\d/);
  await at.fits("phone back with a network");

  // What one tab does with a receipt that another one lists as well holds there too, whatever that one knows of it.
  const unanswered = (r) => (r.request().method() === "POST" ? r.abort() : r.continue());
  async function tabs() {
    const every = "**/api/waiting-receipts{,/change}", other = await open(true, mine, "Übersicht", context), note = (tab, n) => tab.dialog.getByLabel("Note on receipt " + n);
    const both = async (background) => {
      await context.route(every, unanswered);
      await take(background);
      await why(5).getByText("BONFIRE is not answering right now.").waitFor();
      await other.go("Übersicht");
      await collecting(other);
      await until("the other tab lists it", async () => (await other.rows.count()) === 4);
    };
    const type = async (tab, n, text) => {
      await note(tab, n).fill(text);
      await tab.page.keyboard.press("Enter");
    };
    // One removed is not sent any more, though a note is typed there. Its name stays until the server is told, by either of them.
    await both("#bcbcbc");
    await away(5);
    await until("its line is gone", async () => (await at.rows.count()) === 4);
    await type(other, 4, "Too late");
    const tries = posts.length;
    // The new one first, or a try of the page's own could slip through between the two.
    await context.route(full + "/change", unanswered);
    await context.unroute(every);
    await other.again();
    await until("its line is gone there as well", async () => (await other.rows.count()) === 3);
    assert.deepEqual([posts.length, (await at.onDevice()).length], [tries, 1]);
    await context.unroute(full + "/change");
    await other.again();
    await until("the server is told", async () => !(await at.onDevice()).length);
    await at.again();
    // One sent is not sent once more, and a note typed there follows it.
    await both("#cdcdcd");
    await other.page.route(every, unanswered);
    await context.unroute(every);
    await at.again();
    await until("it has gone", async () => (await waiting()).length === 4 && !(await at.onDevice()).length);
    await type(other, 4, "Varnish");
    const sent = posts.length;
    await other.page.unroute(every);
    await other.again();
    await until("the note follows", async () => (await waiting())[3].Note === "Varnish");
    assert.equal(posts.length, sent);
    await away(5);
    await until("it is removed", async () => (await waiting()).length === 3 && (await at.rows.count()) === 4);
    // A note given in one goes with the photo that the other sends, and shows there.
    await both("#dcdcdc");
    await type(at, 5, "Primer");
    await until("it is on the phone", async () => (await at.notes()).join() === "Primer");
    await at.page.route(every, unanswered);
    await context.unroute(every);
    await other.again();
    await until("both arrive", async () => (await waiting())[3]?.Note === "Primer");
    await until("it shows", async () => (await note(other, 4).inputValue()) === "Primer");
    await at.page.unroute(every);
    await at.again();
    await why(5).getByText("Was without a network, now sent.").waitFor();
    await away(5);
    await until("it is removed", async () => (await waiting()).length === 3 && (await at.rows.count()) === 4);
    assert.deepEqual([await at.onDevice(), other.errors], [[], []]);
    await other.page.close();
  }
  // Two tabs send each photo once: the second waits for the first, and then sees that it has gone.
  await context.setOffline(true);
  await take("#bbbbbb");
  await take("#bbbbba");
  await why(4).getByText("No network right now.").waitFor();
  const posts = [], full = "**/api/waiting-receipts";
  context.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/waiting-receipts") && posts.push(r.postDataJSON().ID));
  let goOn = null;
  const held = new Promise((done) => (goOn = done));
  await at.page.route(full, (r) => held.then(() => r.continue()));
  await context.setOffline(false);
  const second = await open(true, mine, "Übersicht", context);
  await until("the second tab waits for its turn", () => second.page.evaluate(async () => (await navigator.locks.query()).pending.length > 0));
  // A note typed in either of them meanwhile stays: neither tab knows of the other's.
  await at.dialog.getByLabel("Note on receipt 4").fill("Valve");
  await at.page.keyboard.press("Enter");
  await second.page.locator('#tabbar [data-act="quickRecord"]').click();
  await second.page.getByRole("button", { name: "Photograph receipts" }).click();
  await second.dialog.getByLabel("Note on receipt 3").fill("Hose");
  await second.page.keyboard.press("Enter");
  await until("both are on the phone", async () => (await second.notes()).join() === "Hose,Valve");
  goOn();
  await until("both follow", async () => (await waiting()).slice(2).map((r) => r.Note).join() === "Hose,Valve");
  await second.press("Done");
  await second.dialog.waitFor({ state: "hidden" });
  await second.page.locator('.task[data-act="bookReceipts"]').getByText("4 receipts are waiting for their booking").waitFor();
  await until("no tab holds it any more", async () => !(await at.onDevice()).length);
  await until("nor sends it", () => second.page.evaluate(async () => !(await navigator.locks.query()).held.length));
  assert.deepEqual([posts.length, (await waiting()).slice(2).map((r) => r.Note)], [2, ["Hose", "Valve"]]);
  await at.page.unroute(full);
  await second.page.close();
  await call("waiting-receipts/change", { ID: (await waiting())[3].ID, Remove: true });
  await tabs();
  // Nor does one stay at the server that another tab was just sending when this one removes it.
  const third = await open(true, mine, "Übersicht", context), listed = third.page.locator('.task[data-act="collectReceipts"]');
  await context.route(full, unanswered);
  await take("#cbcbcb");
  await why(5).getByText("BONFIRE is not answering right now.").waitFor();
  await third.go("Übersicht");
  await listed.getByText("1 is still on this phone").waitFor();
  await context.unroute(full);
  let arrive = null;
  const later = new Promise((done) => (arrive = done));
  await third.page.route(full, (r) => (r.request().method() === "POST" ? later.then(() => r.continue()) : r.continue()));
  await Promise.all([third.page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/waiting-receipts")), third.again()]);
  await away(5);
  await until("its line is gone too", async () => (await at.rows.count()) === 4);
  const reached = third.page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/waiting-receipts"));
  arrive();
  assert.equal((await reached).status(), 200);
  await until("it is removed there as well", async () => (await waiting()).length === 3 && !(await at.onDevice()).length);
  await third.page.unroute(full);
  // And a note typed in a tab that closes at once goes along with the photo another one is just sending.
  await context.route(full, unanswered);
  await take("#ebebeb");
  await why(5).getByText("BONFIRE is not answering right now.").waitFor();
  await third.go("Übersicht");
  await collecting(third);
  await until("the other tab lists it", async () => (await third.rows.count()) === 4);
  let pass = null;
  const waits = new Promise((done) => (pass = done));
  await at.page.route(full, (r) => (r.request().method() === "POST" ? waits.then(() => r.continue()) : r.continue()));
  await context.unroute(full);
  await Promise.all([at.page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/api/waiting-receipts")), at.again()]);
  await third.dialog.getByLabel("Note on receipt 4").fill("Undercoat");
  await third.page.keyboard.press("Enter");
  await until("it is on the phone", async () => (await at.notes()).join() === "Undercoat");
  await third.page.close();
  pass();
  await until("both arrive", async () => (await waiting())[3]?.Note === "Undercoat" && !(await at.onDevice()).length);
  await until("it shows here", async () => (await at.dialog.getByLabel("Note on receipt 5").inputValue()) === "Undercoat");
  await at.page.unroute(full);
  await away(5);
  await until("it is removed", async () => (await waiting()).length === 3 && (await at.rows.count()) === 4);

  // A sign-out leaves nothing of the account on the phone, so it asks first.
  const leaves = at.page.getByRole("button", { name: "Sign out", exact: true });
  await at.page.route(full, (r) => (r.request().method() === "POST" ? r.fulfill({ status: 409, contentType: "text/plain", body: "Too many receipts are waiting. Book or remove some of them first." }) : r.continue()));
  await take("#aaaaaa");
  await why(5).getByText("Too many receipts are waiting. Book or remove some of them first.").waitFor();
  assert.equal(await at.rows.nth(4).getByRole("button", { name: "Try again" }).count(), 1);
  await take("#bbbbbb");
  await why(6).getByText("Too many receipts are waiting. Book or remove some of them first.").waitFor();
  await take("#cccccb");
  await why(7).getByText("Too many receipts are waiting. Book or remove some of them first.").waitFor();
  await away(7);
  await until("a refused one that is removed leaves nothing", async () => (await at.onDevice()).length === 2);
  await at.press("Done");
  await unsent().getByText("2 are still on this phone").waitFor();
  await at.page.getByRole("button", { name: "More", exact: true }).click();
  await leaves.click();
  await at.ask.getByRole("heading", { name: "Sign out and delete 2 receipts?" }).waitFor();
  await at.ask.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await at.onDevice()).length, 2);
  // Where the device does not let go of the last one, that is said before the sign-out, and who stays has both of them still, as they were.
  const tried = posts.length;
  await at.page.evaluate(() => {
    const { delete: given } = IDBObjectStore.prototype, gone = new Set();
    window.repair = () => (IDBObjectStore.prototype.delete = given);
    IDBObjectStore.prototype.delete = function (id) {
      if (gone.add(id).size < 2) return given.call(this, id);
      // A request that comes back with an error, as a failing disk gives it: there is one of that name already.
      return this.keyPath ? this.add({ ID: id }) : this.add("", id);
    };
  });
  await leaves.click();
  await at.ask.getByRole("button", { name: "Sign out and delete" }).click();
  await at.ask.getByRole("heading", { name: "Sign out and leave receipts here?" }).waitFor();
  await at.ask.getByText("Not every receipt could be deleted from this phone.").waitFor();
  await at.ask.getByRole("button", { name: "Cancel" }).click();
  await at.page.evaluate(() => window.repair());
  assert.equal((await at.onDevice()).length, 2);
  await at.page.keyboard.press("Escape");
  await collecting();
  for (const n of [4, 5]) await why(n).getByText("Too many receipts are waiting. Book or remove some of them first.").waitFor();
  assert.equal(posts.length, tried);
  await at.press("Done");
  await at.page.getByRole("button", { name: "More", exact: true }).click();
  await leaves.click();
  await at.ask.getByRole("button", { name: "Sign out and delete" }).click();
  await at.page.locator("#login [name=user]").waitFor();
  assert.deepEqual([await at.onDevice(), (await waiting()).length], [[], 3]);
  assert.deepEqual([...at.errors, ...second.errors, ...third.errors], []);
  await context.close();
}

// A browser that keeps nothing for the page: a photo is on this page only then, so leaving waits for it, or asks.
async function withoutStorage() {
  const context = await device(true);
  await context.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  const at = await open(true, basic(writer, password), "Übersicht", context), { page, dialog, rows, ask } = at, sending = "**/api/waiting-receipts";
  await page.locator('#tabbar [data-act="quickRecord"]').click();
  await page.getByRole("button", { name: "Photograph receipts" }).click();
  await at.says.getByText("3 receipts are waiting for their booking").waitFor();
  const take = async (background) => dialog.locator('[data-collect="photo"]').setInputFiles(await photo(background));
  await page.route(sending, (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await take("#cccccc");
  await rows.nth(3).locator(".collected-why").getByText("The server cannot be reached. Check the connection and try again.").waitFor();
  assert.match(await rows.nth(3).textContent(), /not saved yet/);
  await at.press("Done");
  await ask.getByRole("heading", { name: "Leave without saving 1 receipt?" }).waitFor();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await page.unroute(sending);
  await rows.nth(3).getByRole("button", { name: "Try again" }).click();
  await at.says.getByText("4 receipts are waiting for their booking").waitFor();
  // Leaving waits for what is on its way. A double click asks nothing, and who stays rather than
  // lose it still leaves once it is saved.
  let goOn = null;
  const held = new Promise((done) => (goOn = done));
  await page.route(sending, async (r) => {
    await held;
    await r.continue();
  });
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
  assert.equal((await waiting()).length, 5);
  // Nothing was ever kept here, so a sign-out has nothing to say about it.
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.locator("#login [name=user]").waitFor();
  assert.deepEqual(at.errors, []);
  await context.close();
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
  await offline();
  await withoutStorage();
  await reading();
} finally {
  await clear();
  await browser.close();
}
console.log("Receipts are collected on the phone and booked one after the other");
