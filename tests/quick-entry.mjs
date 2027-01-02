// Entering a booking in one go: its receipt and a new contact are saved with
// it, a phone starts with one tap, an entry closed by mistake comes back, and
// a save whose answer was lost settles itself. The overview lists what is new.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { news as whatsNew } from "../web/news.js";
import { newsEdition } from "../web/news-edition.js";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { holdCheck } from "./navigation.mjs";
import { testPassword } from "./test-password.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 6000, 6900), day = y + "-04-08";
const year = await call("years", { Name: "Quick entry " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
const photo = (background) => sharp({ create: { width: 300, height: 400, channels: 3, background } }).jpeg().toBuffer();
const file = (name, buffer, mimeType = "image/jpeg") => ({ name, mimeType, buffer });
const pages = [file("till.jpg", await photo("#ffffff")), file("back.jpg", await photo("#dddddd"))];
const entries = async () => (await call(route, {})).entries;

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
// Signed in once: many sign-ins side by side are refused.
const first = await browser.newContext();
assert.equal((await first.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
const storageState = await first.storageState();
async function open(phone, path = "/", prepare = async () => {}, signedIn = true) {
  const errors = [];
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone, ...(signedIn && { storageState }) });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The start opens the year chosen last in this tab.
  await page.addInitScript(([user, id]) => sessionStorage.setItem("bonfire-selection-" + user, JSON.stringify([id])), ["leitung", year.ID]);
  await prepare(page);
  await page.goto(base + path);
  if (!signedIn) {
    await page.locator("#login [name=user]").fill("leitung");
    await page.locator("#login [name=pass]").fill(testPassword());
    await page.locator("#login button:not([type=button])").click();
  }
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').waitFor({ state: "attached" });
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await settled();
  const dialog = page.locator("#entry-dialog"), form = dialog.locator("#record");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  return {
    page, context, dialog, form, button, settled, errors,
    says: page.locator("#confirmation"),
    book: async () => {
      await page.evaluate(() => document.querySelector('nav [data-page="Journal"]').click());
      await settled();
    },
    start: async (kind, label, amount) => {
      await recordBooking(page);
      await dialog.locator("[name=type]").selectOption(kind);
      if (!(await form.locator("[name=Label]").isVisible())) await form.locator("details.record-extra > summary").click();
      await form.locator("[name=Label]").fill(label);
      await form.locator("[name=Date]").fill(day);
      await form.locator("[name=amount]").fill(amount);
    },
    saved: () => dialog.waitFor({ state: "hidden" }),
    plain: () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    accessible: async (scope, where) => {
      const report = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
    },
  };
}
const named = async (label) => (await entries()).filter((r) => r.Data.Label === label && r.Kind !== "attachment" && r.Kind !== "attachment-file");

// Receipt and contact with the booking, on a computer and on a phone.
async function together(phone) {
  const tag = randomUUID().slice(0, 8);
  // The search shows once there is a contact to find.
  await call(route, { Ops: [{ ID: randomUUID(), Kind: "contact", Target: randomUUID(), Base: 0, Data: { Label: "Known " + tag, Date: day } }] });
  const at = await open(phone), { page, form, button, dialog } = at;
  await at.book();
  await at.start("expense", "Hoses " + tag, "48,20");
  const receipt = form.locator(".receipt-field"), list = receipt.locator(".photo-pages li");
  assert.equal(await receipt.locator(".take-photo").isVisible(), phone, "the camera is offered where there is one");
  assert.equal(await receipt.locator(".paste-hint").isVisible(), !phone);
  assert.equal(await receipt.locator("[data-take-photo]").getAttribute("capture"), "environment");
  await receipt.locator(phone ? "[data-take-photo]" : "[name=file]").setInputFiles(pages[0]);
  assert.equal(await list.count(), 1);
  await receipt.getByRole("button", { name: "Remove the receipt" }).click();
  assert.equal(await list.count(), 0);
  // A picture pasted into the form is added; cells of a spreadsheet are not.
  const paste = (text) => page.evaluate(async ([bytes, text]) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "pasted.jpg", { type: "image/jpeg" }));
    if (text) data.setData("text/plain", text);
    document.querySelector("#record [name=Label]").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, [[...pages[0].buffer], text]);
  await paste("48,20");
  assert.equal(await list.count(), 0);
  // Nothing is added to a PDF.
  await receipt.locator("[name=file]").setInputFiles(file("bill.pdf", Buffer.from("%PDF-1.4\n"), "application/pdf"));
  assert.equal(await receipt.locator(".take-photo").isVisible(), false);
  await paste("");
  assert.equal(await list.count(), 1);
  await receipt.getByRole("button", { name: "Remove the receipt" }).click();
  assert.equal(await receipt.locator(".take-photo").isVisible(), phone);
  await paste("");
  assert.equal(await list.count(), 1);
  await receipt.locator("[data-add-pages]:not([data-take-photo])").setInputFiles(pages[1]);
  await receipt.getByText(/^2 pages will be saved as one PDF/).waitFor();

  // A name the list does not know is added with one press and complete there.
  await form.locator("details.record-extra > summary").click();
  await form.locator(".contact-cell .picker-search").fill("Supplier " + tag);
  await form.getByRole("button", { name: "Add “Supplier " + tag + "” as a new contact" }).click();
  const contact = form.locator(".new-contact");
  assert.equal(await contact.locator("[name=newContactName]").inputValue(), "Supplier " + tag);
  assert.equal(await form.locator("[name=Contact]").isVisible(), false);
  await contact.locator("[name=newContactStreet]").fill("Example lane 1");
  await contact.locator("[name=newContactZip]").fill("9999");
  await contact.locator("[name=newContactTown]").fill("Example town");
  assert.ok(await at.plain());
  await at.accessible("#entry-dialog", (phone ? "phone" : "computer") + " expense with receipt and contact");
  const sent = page.waitForRequest((r) => r.url().includes("/api/online?") && r.postDataJSON()?.Ops?.length);
  await button("Save").click();
  assert.deepEqual((await sent).postDataJSON().Ops.map((o) => o.Kind), ["contact", "expense", "attachment", "attachment-file"], "one request carries them all");
  await at.saved();
  const [booking] = await named("Hoses " + tag), all = await entries();
  const document = all.find((r) => r.Kind === "attachment" && r.Data.Reference === booking.ID);
  assert.equal(document.Data.Filename, "pasted.pdf");
  const supplier = all.find((r) => r.Kind === "contact" && r.ID === booking.Data.Contact);
  assert.equal(supplier.Data.Label, "Supplier " + tag);
  assert.equal(supplier.Data.Address, "Example lane 1\n9999 Example town");
  assert.equal(supplier.Data.Fields.town, "Example town");
  await at.settled();
  assert.equal(await page.locator("article .journal .doc-mark").count() > 0, true);

  // The same name is not entered twice, and the list is still there to choose from.
  await at.start("expense", "Couplings " + tag, "5,00");
  await form.locator("details.record-extra > summary").click();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await contact.locator("[name=newContactName]").fill("supplier  " + tag);
  await button("Save").click();
  await dialog.getByRole("alert").getByText("A contact with this name exists already.", { exact: false }).waitFor();
  await form.getByRole("button", { name: "Choose from the contacts instead" }).click();
  await form.locator("[name=Contact]").selectOption(supplier.ID);
  await button("Save").click();
  await at.saved();
  assert.equal((await named("Couplings " + tag))[0].Data.Contact, supplier.ID);
  assert.equal((await entries()).filter((r) => r.Kind === "contact" && r.Data.Label.toLowerCase().startsWith("supplier") && r.Data.Label.includes(tag)).length, 1);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// An entry closed by mistake comes back with its photo and its new contact.
async function broughtBack(phone) {
  const tag = randomUUID().slice(0, 8), at = await open(phone), { page, form, button, dialog } = at;
  const offer = page.locator("#discarded");
  await at.book();
  // Nothing typed, nothing offered.
  await recordBooking(page);
  await button("Cancel").click();
  await at.saved();
  assert.equal(await offer.textContent(), "");
  await at.start("expense", "Closed " + tag, "7,30");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  // Leaving the camera or the choice of a file leaves the entry as it is.
  await form.locator("[name=file]").evaluate((input) => input.dispatchEvent(new Event("cancel", { bubbles: true })));
  assert.equal(await dialog.locator(".discard-check").count(), 0);
  await form.locator("details.record-extra > summary").click();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await form.locator("[name=newContactName]").fill("Returned " + tag);
  await button("Cancel").click();
  await at.saved();
  await offer.getByText("Closed " + tag + " · € 7,30").waitFor();
  assert.ok(await at.plain());
  await at.accessible("#discarded", (phone ? "phone" : "computer") + " bring back");
  if (phone) {
    const [end, bar] = await page.evaluate(() => [document.querySelector("#discarded").getBoundingClientRect().bottom, document.querySelector("#tabbar").getBoundingClientRect().top]);
    assert.ok(end <= bar, "the offer stays above the bar");
  }
  // Without a connection it stays on offer.
  await page.route("**/api/online?*", (r) => r.abort("failed"), { times: 1 });
  await offer.getByRole("button", { name: "Bring back" }).click();
  await page.locator("#notice").getByText("The server cannot be reached.", { exact: false }).waitFor();
  await offer.getByRole("button", { name: "Bring back" }).click();
  await form.waitFor();
  assert.equal(await form.locator("[name=Label]").inputValue(), "Closed " + tag);
  assert.equal(await form.locator("[name=amount]").inputValue(), "7,30");
  assert.equal(await form.locator(".photo-pages li").count(), 1);
  assert.equal(await form.locator("[name=newContactName]").inputValue(), "Returned " + tag);
  assert.equal(await offer.textContent(), "");
  await button("Save").click();
  await at.saved();
  const [booking] = await named("Closed " + tag), all = await entries();
  assert.ok(all.some((r) => r.Kind === "attachment" && r.Data.Reference === booking.ID));
  assert.equal(all.find((r) => r.ID === booking.Data.Contact).Data.Label, "Returned " + tag);
  // Another type keeps the photo and the new contact, and shows both.
  await at.start("expense", "Without a field " + tag, "2,10");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  // The wish for the full resolution goes along with the file.
  const full = form.locator("[name=fullPhoto]");
  await full.evaluate((box) => { box.checked = true; });
  await dialog.locator("[name=type]").selectOption("sponsorship");
  assert.equal(await full.count(), 0);
  await dialog.locator("[name=type]").selectOption("income");
  assert.equal(await full.isChecked(), true);
  await dialog.locator("[name=type]").selectOption("sponsorship");
  await button("Save").click();
  await dialog.getByRole("alert").getByText("This type of transaction takes no receipt.", { exact: false }).waitFor();
  await page.keyboard.press("Escape");
  await button("Discard entry").click();
  await at.start("expense", "Turned " + tag, "2,00");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  await form.locator("details.record-extra > summary").click();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await form.locator("[name=newContactName]").fill("Turned contact " + tag);
  // Types without a field for one of them on the way hold it.
  await dialog.locator("[name=type]").selectOption("fee");
  assert.equal(await form.locator("[name=newContactName]").count(), 0);
  // Closed or reloaded there, it is still a part of the entry.
  await page.reload();
  await button("Resume entry").click();
  await form.waitFor();
  assert.equal(await dialog.locator("[name=type]").inputValue(), "fee");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  await button("Cancel").click();
  await offer.getByRole("button", { name: "Bring back" }).click();
  await form.waitFor();
  await dialog.locator("[name=type]").selectOption("sponsorship");
  assert.equal(await form.locator("[name=file]").count(), 0);
  await dialog.locator("[name=type]").selectOption("donation");
  assert.equal(await form.locator("[name=donorMode]:checked").inputValue(), "contact");
  assert.equal(await form.locator("[name=newContactName]:visible").inputValue(), "Turned contact " + tag);
  await dialog.locator("[name=type]").selectOption("income");
  assert.ok(await form.locator(".photo-pages li").isVisible());
  assert.ok(await form.locator("[name=newContactName]").isVisible());
  await button("Save").click();
  await at.saved();
  const [turned] = await named("Turned " + tag);
  assert.equal(turned.Kind, "income");
  assert.ok((await entries()).some((r) => r.Kind === "attachment" && r.Data.Reference === turned.ID));
  // It goes by itself after a while.
  await at.start("income", "Forgotten " + tag, "1,00");
  await page.clock.install();
  await button("Cancel").click();
  await offer.getByText("Forgotten " + tag, { exact: false }).waitFor();
  await page.mouse.move(5, 5);
  await page.evaluate(() => document.activeElement?.blur());
  await page.clock.runFor(23000);
  assert.equal(await offer.textContent(), "");
  assert.equal(await dialog.isVisible(), false);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// A save whose answer is lost is looked up, and sent again only if it is missing.
async function lost() {
  // The page asks every 30 seconds whether the server answers, and clicks wait
  // for nothing meanwhile. Here it asks only when told to.
  const at = await open(false, "/", (page) => page.addInitScript(() => {
    const every = window.setInterval;
    window.setInterval = (run, time, ...more) => (time === 30000 ? 0 : every(run, time, ...more));
  }));
  const tag = randomUUID().slice(0, 8), { page, form, button, dialog } = at;
  const note = "Saved. The connection was gone for a moment; BONFIRE checked that the entry is stored once.";
  const writes = [];
  page.on("request", (r) => r.url().includes("/api/online?") && r.postDataJSON()?.Ops && writes.push(r.postDataJSON()));
  await at.book();
  // It never arrived, twice: the third time goes through, unchanged.
  await at.start("expense", "Never arrived " + tag, "3,10");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  await page.route("**/api/online?*", (r) => r.abort("failed"), { times: 2 });
  const checked = await holdCheck(page);
  await button("Save").click();
  await dialog.getByText("BONFIRE is checking whether the entry was saved", { exact: false }).waitFor();
  checked();
  await at.saved();
  await at.says.getByText(note).waitFor();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1], "the same save goes out again");
  assert.equal((await named("Never arrived " + tag)).length, 1);
  // It arrived and only the answer was lost: nothing is sent again.
  writes.length = 0;
  await at.start("expense", "Answer lost " + tag, "3,20");
  await page.route("**/api/online?*", async (r) => { await r.fetch(); await r.abort("failed"); }, { times: 1 });
  await button("Save").click();
  await at.saved();
  await at.says.getByText(note).waitFor();
  assert.equal(writes.length, 1);
  assert.equal((await named("Answer lost " + tag)).length, 1);
  // Refused on the second try: the entry is open again, with the reason.
  await at.start("expense", "Refused " + tag, "3,30");
  let tries = 0;
  await page.route("**/api/online?*", (r) => {
    if (!r.request().postDataJSON()?.Ops) return r.continue();
    return ++tries === 1 ? r.abort("failed") : r.fulfill({ status: 422, body: "Validation rejected this entry." });
  });
  await button("Save").click();
  await dialog.getByRole("alert").getByText("Validation rejected this entry.").waitFor();
  assert.ok(await form.evaluate((f) => !f.inert));
  assert.equal(await dialog.locator(".entry-status").textContent(), "");
  await page.unroute("**/api/online?*");
  await button("Save").click();
  await at.saved();
  assert.equal((await named("Refused " + tag)).length, 1);
  // Another request got in the way of the second try: that refuses nothing.
  // One whose reason was cut off on the way is none either.
  for (const [label, met] of [["Collided ", { json: { message: "A concurrent change interrupted this request. Refresh and try again.", code: "interrupted" } }], ["Cut off ", { contentType: "application/json", body: '{"message":"A conc' }]]) {
    await at.start("expense", label + tag, "3,35");
    tries = 0;
    await page.route("**/api/online?*", (r) => {
      if (!r.request().postDataJSON()?.Ops || ++tries > 2) return r.continue();
      return tries === 1 ? r.abort("failed") : r.fulfill({ status: 409, ...met });
    });
    await button("Save").click();
    await at.saved();
    assert.equal(tries, 3);
    await page.unroute("**/api/online?*");
    assert.equal((await named(label + tag)).length, 1);
  }
  // No answer for longer: the person can check, and BONFIRE does so by itself
  // as soon as the server answers again.
  await at.start("expense", "Long gap " + tag, "3,40");
  let gone = true;
  await page.route("**/api/online?*", (r) => (gone ? r.abort("failed") : r.continue()));
  await button("Save").click();
  await button("Refresh entries").waitFor();
  assert.ok(await form.evaluate((f) => f.inert));
  // Escape asks first, and can be answered although the form is locked.
  await page.keyboard.press("Escape");
  await button("Keep editing").click();
  assert.equal(await dialog.locator(".discard-check").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Refresh entries");
  // Asked by hand meanwhile, it is still waited for.
  await button("Refresh entries").click();
  await dialog.getByRole("alert").getByText("The server cannot be reached.", { exact: false }).waitFor();
  assert.ok(await page.evaluate(() => JSON.parse(sessionStorage.getItem("bonfire-record-draft")).attempt.Ops.length));
  gone = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await at.saved();
  assert.equal((await named("Long gap " + tag)).length, 1);
  await page.unroute("**/api/online?*");
  // So it does after an answer of the server that settles nothing.
  await at.start("expense", "Fault " + tag, "3,45");
  let fault = true;
  await page.route("**/api/online?*", (r) => (!fault ? r.continue() : r.request().postDataJSON()?.Ops ? r.abort("failed") : r.fulfill({ status: 500, body: "The database operation failed." })));
  await button("Save").click();
  await button("Refresh entries").waitFor();
  await button("Refresh entries").click();
  await dialog.getByRole("alert").getByText("The database operation failed.", { exact: false }).waitFor();
  fault = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await at.saved();
  assert.equal((await named("Fault " + tag)).length, 1);
  await page.unroute("**/api/online?*");
  // One the server fails on is not sent over and over: the person decides.
  await at.start("expense", "Failing " + tag, "3,46");
  writes.length = 0;
  await page.route("**/api/online?*", (r) => (r.request().postDataJSON()?.Ops ? r.fulfill({ status: 500, body: "The database operation failed." }) : r.continue()));
  await button("Save").click();
  await button("Refresh entries").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await button("Retry original entry").waitFor();
  const asked = page.waitForResponse("**/health");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await asked;
  assert.equal(writes.length, 2);
  await page.unroute("**/api/online?*");
  await button("Retry original entry").click();
  await at.saved();
  assert.equal((await named("Failing " + tag)).length, 1);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// A sign-in that ends while the entry is on its way: whoever signs in next
// does not send it, and nothing asks for it meanwhile.
// preparing: the sign-in ends before the entry has gone out, while its receipt
// is still being prepared. Then nothing is sent at all.
async function signedOut(preparing) {
  const tag = randomUUID().slice(0, 8);
  let over = false;
  const at = await open(false, "/", (page) => page.route("**/api/session", (r) =>
    r.request().method() !== "GET" ? r.continue() : over ? r.fulfill({ status: 401, body: "Sign in again." }) : r.fulfill({ json: { seconds: 3, renewable: true } })));
  const { page, button } = at;
  await at.book();
  await at.start("expense", "Signed out " + tag, "3,55");
  const gone = Promise.withResolvers();
  if (preparing) {
    await at.form.locator("[name=file]").setInputFiles(file("late.pdf", Buffer.from("%PDF-1.4\n"), "application/pdf"));
    await page.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (kind, data) => {
        if (data.byteLength < 200 && new TextDecoder().decode(data).endsWith("|1")) await new Promise((goOn) => { window.goOn = goOn; });
        return digest(kind, data);
      };
    });
    await button("Save").click();
    await page.waitForFunction(() => window.goOn);
  } else {
    const taken = page.waitForRequest("**/api/online?*");
    await page.route("**/api/online?*", async (r) => { await gone.promise; await r.abort("failed"); }, { times: 1 });
    await button("Save").click();
    await taken;
  }
  over = true;
  await page.locator("#login [name=user]").waitFor();
  const asked = [];
  page.on("request", (r) => r.url().includes("/api/online?") && asked.push(r.postData()));
  if (preparing) await page.evaluate(() => window.goOn());
  else gone.resolve();
  await page.waitForTimeout(2500);
  assert.deepEqual(asked, []);
  assert.equal((await named("Signed out " + tag)).length, 0);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// Another account signs in in a second tab while an entry is on its way. The
// first tab neither saves nor looks anything up in its name, and keeps the
// entry for its own account.
async function otherTab() {
  const tag = randomUUID().slice(0, 8), other = "tab-" + tag, password = randomUUID();
  await createUser(admin, { Name: other, Password: password, Role: "Write", Event: ledger.ID });
  const at = await open(false, "/", async () => {}, false), { page, button } = at;
  await at.book();
  await at.start("expense", "Other tab " + tag, "3,60");
  await page.route("**/api/online?*", async (r) => {
    const basic = "Basic " + Buffer.from(other + ":" + password).toString("base64");
    assert.equal((await at.context.request.post(base + "/api/login", { headers: { Authorization: basic } })).status(), 200);
    await r.abort("failed");
  }, { times: 1 });
  const answers = [];
  page.on("response", (r) => r.url().includes("/api/online?") && answers.push(r.status()));
  await button("Save").click();
  await page.locator("#login [name=user]").waitFor();
  assert.deepEqual([...new Set(answers)], [401]);
  assert.equal((await named("Other tab " + tag)).length, 0);
  // Nor do the news count as read for the other account.
  const news = await at.context.request.post(base + "/api/news", { data: { Seen: 1 }, headers: { "X-Bonfire-Account": "leitung" } });
  assert.equal(news.status(), 401);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await button("Resume entry").waitFor();
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// A server that takes the entry and then says nothing is given up on.
async function silent() {
  const tag = randomUUID().slice(0, 8), at = await open(false), { page, button } = at;
  await at.book();
  await at.start("expense", "Silent " + tag, "3,50");
  await page.clock.install();
  const taken = page.waitForRequest("**/api/online?*");
  await page.route("**/api/online?*", () => {}, { times: 1 });
  await button("Save").click();
  await taken;
  await page.clock.runFor(19000);
  assert.ok(await at.dialog.getByText("Saving…").first().isVisible(), "given up too early");
  await page.clock.runFor(1500);
  await at.saved();
  assert.equal((await named("Silent " + tag)).length, 1);
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// Reloaded while a booking with its photo is on its way, and the tab could not
// keep the photo: chosen again, both go out as the save they were.
async function reloaded() {
  const tag = randomUUID().slice(0, 8), at = await open(true), { page, form, button, dialog } = at;
  await at.book();
  const large = await sharp(Buffer.from(Array.from({ length: 900 * 900 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 900, height: 900, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
  await page.evaluate(() => sessionStorage.setItem("filler", "x".repeat(4900000)));
  await at.start("expense", "Reloaded " + tag, "3,60");
  await form.locator("[name=file]").setInputFiles(file("large.jpg", large));
  const saves = (r) => r.url().includes("/api/online?") && r.postDataJSON()?.Ops, taken = page.waitForRequest(saves);
  await page.route("**/api/online?*", (r) => (saves(r.request()) ? undefined : r.continue()));
  // An income keeps the field folded away: it opens for the choice.
  await dialog.locator("[name=type]").selectOption("income");
  await button("Save").click();
  await taken;
  await page.unroute("**/api/online?*");
  await page.reload();
  // Resumed without a server, it is looked up as soon as there is one.
  let gone = true;
  await page.route("**/api/online?*", (r) => (gone && r.request().postDataJSON()?.CheckOperation ? r.abort("failed") : r.continue()));
  await button("Resume entry").click();
  await dialog.getByRole("alert").getByText("The server cannot be reached.", { exact: false }).waitFor();
  gone = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await dialog.getByRole("alert").getByText("Choose its file again and save", { exact: false }).waitFor();
  assert.ok(await form.locator(".receipt-field").isVisible());
  assert.ok(await form.locator("[name=amount]").evaluate((i) => i.inert), "only the file is missing");
  assert.ok(await dialog.locator("[name=type]").isDisabled());
  // Another file would be another save.
  await form.locator("[name=file]").setInputFiles(pages[0]);
  await button("Save").click();
  await dialog.getByRole("alert").getByText("Choose the file this entry was sent with.", { exact: false }).waitFor();
  await form.locator("[name=file]").setInputFiles(file("large.jpg", large));
  await button("Save").click();
  await at.saved();
  const [booking, ...more] = await named("Reloaded " + tag);
  assert.equal(more.length, 0);
  assert.equal((await entries()).filter((r) => r.Kind === "attachment" && r.Data.Reference === booking.ID).length, 1);
  // A draft that lost its receipt is not saved without it unasked.
  await at.start("expense", "Without " + tag, "3,70");
  await form.locator("[name=file]").setInputFiles(pages[0]);
  await page.reload();
  await button("Resume entry").click();
  await dialog.getByText("Select the attachment again.", { exact: false }).waitFor();
  // Nor in another type, one without a field for it included.
  await dialog.locator("[name=type]").selectOption("sponsorship");
  await button("Save").click();
  await dialog.getByRole("alert").getByText("This type of transaction takes no receipt.", { exact: false }).waitFor();
  await dialog.locator("[name=type]").selectOption("income");
  await button("Save").click();
  await dialog.getByRole("alert").getByText("The receipt of this booking is missing.", { exact: false }).waitFor();
  assert.ok(await form.locator(".receipt-field").isVisible(), "the field is folded away");
  await button("Save").click();
  await at.saved();
  const [without] = await named("Without " + tag);
  assert.ok(!(await entries()).some((r) => r.Kind === "attachment" && r.Data.Reference === without.ID));
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// A new contact with an invoice to pay, a sponsorship and a donation; it reads
// like one entered on the contacts page.
async function contacts() {
  const tag = randomUUID().slice(0, 8), at = await open(true), { page, form, button, dialog } = at;
  await at.book();
  for (const kind of ["bill", "sponsorship", "donation"]) {
    await at.start(kind, kind + " " + tag, "20,00");
    if (kind === "donation") await form.locator('[name=donorMode][value="contact"]').check();
    const add = form.getByRole("button", { name: "Add a new contact" });
    if (!(await add.isVisible())) await form.locator("details.record-extra > summary").click();
    await add.click();
    await form.locator("[name=newContactName]").fill("New " + kind + " " + tag);
    await form.locator("[name=newContactStreet]").fill("Example lane 2");
    await form.locator("[name=newContactZip]").fill("9999");
    await form.locator("[name=newContactTown]").fill("Example town");
    await form.locator("[name=newContactEmail]").fill("someone@example.invalid");
    assert.equal(await form.locator(".receipt-field").count(), kind === "sponsorship" ? 0 : 1);
    await button("Save").click();
    await form.waitFor({ state: "detached" });
    await at.settled();
    // The document of the entry is offered next, where it has one.
    if (await dialog.isVisible()) {
      await page.keyboard.press("Escape");
      await at.saved();
    }
    const [booking] = await named(kind + " " + tag);
    const contact = (await entries()).find((r) => r.ID === booking.Data.Contact);
    assert.equal(contact?.Data.Label, "New " + kind + " " + tag);
  }
  // A donor who is no contact after all takes the new one back.
  await at.start("donation", "Person " + tag, "2,00");
  await form.locator('[name=donorMode][value="contact"]').check();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await form.locator("[name=newContactName]").fill("Taken back " + tag);
  await form.locator('[name=donorMode][value="person"]').check();
  await dialog.locator("[name=type]").selectOption("expense");
  assert.equal(await form.locator("[name=newContact]").isChecked(), false);
  await page.keyboard.press("Escape");
  await button("Discard entry").click();
  // One that an invoice fills in beside the new contact, unusable, does not replace it.
  await at.start("expense", "Beside " + tag, "2,00");
  await form.locator("details.record-extra > summary").click();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await form.locator("[name=newContactName]").fill("Still wanted " + tag);
  await form.locator("[name=Contact]").evaluate((select) => { select.value = [...select.options].find((o) => o.value).value; });
  await dialog.locator("[name=type]").selectOption("fee");
  await dialog.locator("[name=type]").selectOption("income");
  assert.equal(await form.locator("[name=newContactName]").inputValue(), "Still wanted " + tag);
  await page.keyboard.press("Escape");
  await button("Discard entry").click();
  // An existing contact chosen in the type between replaces the new one.
  await at.start("expense", "Replaced " + tag, "2,00");
  await form.locator("details.record-extra > summary").click();
  await form.getByRole("button", { name: "Add a new contact" }).click();
  await form.locator("[name=newContactName]").fill("Not wanted " + tag);
  await dialog.locator("[name=type]").selectOption("payment");
  assert.equal(await form.locator("[name=newContactName]").count(), 0);
  const chosen = await form.locator("[name=Contact]").evaluate((select) => {
    select.value = [...select.options].find((o) => o.value).value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value;
  });
  await dialog.locator("[name=type]").selectOption("expense");
  assert.equal(await form.locator("[name=Contact]").inputValue(), chosen);
  assert.equal(await form.locator("[name=newContact]").isChecked(), false);
  await page.keyboard.press("Escape");
  await button("Discard entry").click();
  await page.evaluate(() => document.querySelector('nav [data-page="Kontakte"]').click());
  await at.settled();
  await page.locator('article [data-act="focusEntry"]').first().click();
  await form.locator('[name=contactType][value="company"]').check();
  await form.locator("[name=Label]:visible").fill("Page " + tag);
  for (const [name, value] of [["street", "Example lane 2"], ["zip", "9999"], ["town", "Example town"], ["email", "someone@example.invalid"]])
    await form.locator("[name=field_" + name + "]").fill(value);
  await button("Save").click();
  await at.saved();
  const shape = async (label) => {
    const { Address, Fields } = (await entries()).concat((await call("online?event=" + ledger.ID, {})).entries).find((r) => r.Kind === "contact" && r.Data.Label === label).Data;
    return { Address, street: Fields.street, zip: Fields.zip, town: Fields.town, email: Fields.email };
  };
  assert.deepEqual(await shape("New bill " + tag), await shape("Page " + tag));
  assert.deepEqual(at.errors, []);
  await at.context.close();
}

// One tap on the phone, the icon's shortcuts, and the list of what is new.
async function oneTap() {
  const seen = [];
  const at = await open(true, "/", (page) => page.route("**/api/news", (r) => {
    if (r.request().method() === "POST") seen.push(r.request().postDataJSON());
    return r.fulfill({ json: { seen: r.request().method() === "POST" ? newsEdition : 0 } });
  })), { page, form, dialog } = at;
  // The list is folded to its title and says how many came with the last update.
  const latest = whatsNew.filter((item) => item.edition === newsEdition), news = page.getByRole("group", { name: "New in BONFIRE" });
  await news.waitFor();
  assert.equal(await news.locator("li").first().isVisible(), false);
  assert.equal(await news.locator(":scope > summary").innerText(), "New in BONFIRE " + latest.length + " changes with the last update");
  await news.locator(":scope > summary").tap();
  // Open, it shows what the last update brought; what came before waits under it.
  const older = news.locator("#older-news"), seenNow = () => news.locator("li strong").filter({ visible: true }).allInnerTexts();
  assert.deepEqual(await seenNow(), latest.map((item) => item.title));
  await older.getByText("Older changes (" + (whatsNew.length - latest.length) + ")", { exact: true }).tap();
  await news.getByText(whatsNew.at(-1).title, { exact: true }).waitFor();
  assert.deepEqual(await seenNow(), whatsNew.map((item) => item.title));
  assert.ok(await at.plain());
  await at.accessible("#news", "what is new");
  await news.getByRole("button", { name: "Open the form: Receipt together with the booking" }).click();
  await form.locator(".receipt-field").waitFor();
  assert.equal(await dialog.locator("[name=type]").inputValue(), "expense");
  await page.keyboard.press("Escape");
  await at.saved();
  await page.evaluate(() => document.querySelector('nav [data-page="Übersicht"], #tabbar [data-page="Übersicht"]').click());
  await news.getByRole("button", { name: "Got it" }).click();
  await news.waitFor({ state: "hidden" });
  assert.deepEqual(seen, [{ Seen: newsEdition }]);
  const record = page.locator("#tabbar").getByRole("button", { name: "Record", exact: true });
  await record.click();
  const camera = page.waitForEvent("filechooser");
  await dialog.locator(".quick-record").filter({ hasText: "Expense with receipt" }).click();
  await (await camera).setFiles(pages[0]);
  assert.equal(await form.locator(".photo-pages li").count(), 1);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await at.saved();
  await record.click();
  await dialog.locator(".quick-record").filter({ hasText: "Straight to the amount" }).click();
  await form.waitFor();
  assert.equal(await dialog.locator("[name=type]").inputValue(), "income");
  await page.waitForFunction(() => document.activeElement?.name === "amount");
  assert.ok(await form.locator("[name=amount]").evaluate((field) => { const at = field.getBoundingClientRect(); return at.top >= 0 && at.bottom <= innerHeight; }));
  assert.deepEqual(at.errors, []);
  await at.context.close();
  const manifest = await (await fetch(base + "/manifest.webmanifest")).json();
  // Both ways: still signed in, and signed in first, as mostly from the icon.
  await Promise.all(manifest.shortcuts.map(async ({ url }, i) => {
    const by = await open(true, url, undefined, i === 0);
    await by.form.waitFor();
    assert.equal(await by.dialog.locator("[name=type]").inputValue(), new URL(url, base).searchParams.get("record"));
    assert.equal(new URL(by.page.url()).search, "", "a reload does not open it again");
    if (i === 0) {
      // An entry left open comes first, and what the icon asked for after it.
      await by.form.locator("[name=Label]").fill("Left open");
      await by.page.goto(new URL("/?record=income", base).href);
      await by.page.getByRole("button", { name: "Discard draft" }).click();
      await by.form.waitFor();
      assert.equal(await by.dialog.locator("[name=type]").inputValue(), "income");
      assert.equal(new URL(by.page.url()).search, "");
    }
    assert.deepEqual(by.errors, []);
    await by.context.close();
  }));
  // A year with two cashbooks opens none by itself: the shortcut takes the one chosen.
  const two = await open(true, "/?record=income", (page) => page.route("**/api/events", async (r) => {
    const response = await r.fetch(), events = await response.json();
    await r.fulfill({ response, json: [...events, { ...ledger, ID: randomUUID(), Name: "Second cashbook" }] });
  }));
  await two.page.evaluate(() => document.querySelector('#tabbar [data-page="Journal"]').click());
  await two.page.locator('article [data-space="' + ledger.ID + '"]').first().click();
  await two.form.waitFor();
  assert.equal(await two.dialog.locator("[name=type]").inputValue(), "income");
  assert.deepEqual(two.errors, []);
  await two.context.close();
}

try {
  const results = await Promise.allSettled([together(false), together(true), broughtBack(false), broughtBack(true), lost(), signedOut(false), signedOut(true), otherTab(), silent(), reloaded(), contacts(), oneTap()]);
  for (const { reason } of results) if (reason) console.error(reason);
  assert.ok(results.every((r) => r.status === "fulfilled"), "a part of the quick entry failed");
  console.log("PASS quick entry");
} finally {
  await browser.close();
}
