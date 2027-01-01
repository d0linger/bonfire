// A receipt that someone else has is asked for with a link. An administrator allows it first; then the details of a booking
// that lacks its receipt have a message to send, with a link that needs no account. Whoever opens it is told which receipt is
// wanted, and no amount, and sends a photo. It waits at its booking until it is accepted or refused.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { testPassword } from "./test-password.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 9410, 9890);
const year = await call("years", { Name: "Receipts by link " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const event = await call("events", { Name: "Summer party " + y, Year: year.ID, Starts: y + "-07-01", Ends: y + "-07-02" });
const tag = randomUUID().slice(0, 8), writer = "Asks" + tag, reader = "Looks" + tag, password = "Asks for receipts of " + tag;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
// What an earlier run left goes first: the links with the permission, and what came by them.
const allow = (Allowed) => call("admin/receipt-links", { Allowed, CurrentPassword: testPassword(), Code: "" });
const clear = async () => {
  await allow(false);
  for (const { ID } of await call("waiting-receipts")) await call("waiting-receipts/change", { ID, Remove: true });
};
await clear();
const spend = async (Label, cents, issuer, Date = y + "-06-14") => {
  const ID = randomUUID();
  await call(route, { Ops: [{ ID: randomUUID(), Target: ID, Kind: "expense", Data: { Label, Date, Amount: cents, Method: "", Fields: { issuer } } }] });
  return ID;
};
const fuel = await spend("Fuel for the pump", 8460, "Brunner"), paint = await spend("Paint for the gate", 3790, "Holzer"), rope = await spend("Ropes", 2150, ""), screws = await spend("Screws", 1290, "");
const receiptsOf = async (booking) => (await call(route, {})).entries.filter((r) => r.Kind === "attachment" && r.Data.Reference === booking);
const photo = async (background, name = "IMG_0412.jpg") => ({ name, mimeType: "image/jpeg", buffer: await sharp({ create: { width: 900, height: 1200, channels: 3, background } }).jpeg().toBuffer() });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const device = (phone, more = {}) => browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone, ...more });
const problems = [];
const watched = async (context) => {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => problems.push(error.message));
  return page;
};
const fits = async (page, where, what) => {
  const report = await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
};
async function open(phone, account, where = "Journal", at = ledger.ID, more = {}) {
  const context = await device(phone, more);
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await watched(context), dialog = page.locator("#entry-dialog"), card = dialog.locator(".receipt-request");
  if (more.shares) await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: async (data) => void (window.shared = data) }));
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const go = async (to, space = at) => {
    await page.goto("about:blank");
    await page.goto(base + "/#" + encodeURIComponent(to) + "/" + year.ID + "/" + space);
    await page.locator("article h1").waitFor();
    await settled();
  };
  await go(where);
  return {
    context, page, dialog, card, go, settled, ask: page.locator(".confirm-step"), came: page.locator('.task[data-act="requestedReceipt"]'),
    details: async (booking) => {
      await page.locator('[data-booking-detail="' + booking + '"]').first().click();
      await dialog.locator("h3").getByText("Supporting documents").waitFor();
    },
    press: (name) => card.getByRole("button", { name, exact: true }).click(),
    title: (text) => card.getByRole("heading", { name: text, exact: true }).waitFor(),
    message: () => card.getByLabel("Message with the link").inputValue(),
  };
}
const linkIn = (message) => {
  const [link] = /\S+\/beleg#[0-9a-f]{32}/.exec(message);
  // The address is the one this page has, or the one BONFIRE was set up for; here both are this stack.
  return base + "/beleg" + new URL(link).hash;
};
// Whoever has the link, without an account.
async function guest(link, phone = true, more = {}) {
  const context = await device(phone, more), page = await watched(context), asked = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(link);
  return { context, page, asked, is: (title) => page.getByRole("heading", { name: title, exact: true }).waitFor(), file: page.locator("#ways input").last() };
}
const over = "This link no longer works", thanks = "Thank you, the receipt has arrived";

// Until it is allowed, a booking only takes a receipt by hand. An administrator allows it, with their password.
async function switchOn() {
  const at = await open(false, admin), { page, dialog } = at;
  await at.details(fuel);
  assert.equal(await at.card.count(), 0);
  await dialog.getByRole("button", { name: "Attach receipt" }).waitFor();
  await call("receipt-requests", { Event: ledger.ID, Booking: fuel }, 403);
  await dialog.locator(".entry-close").click();
  await at.go("Benutzer");
  await page.getByRole("button", { name: "Sign-in policy" }).click();
  const form = page.locator(".receipt-links"), save = form.getByRole("button", { name: "Save" }), secret = form.getByLabel("Your current password");
  assert.ok(await form.getByRole("radio", { name: "Off" }).isChecked());
  assert.equal(await save.isVisible(), false);
  await form.getByRole("radio", { name: /^On/ }).check();
  await form.getByText("Others must be able to reach BONFIRE from outside your network.").waitFor();
  await fits(page, ".receipt-links", "the switch");
  await secret.fill("not the password");
  await save.click();
  await form.getByRole("alert").getByText(/\S/).waitFor();
  await secret.fill(testPassword());
  await save.click();
  await page.getByText("Saved. Ask for a receipt in the details of a booking that lacks it.").waitFor();
  // The pages open already know it, without reading the books again.
  await page.locator('#sidebar [data-page="Journal"]').first().click();
  await at.details(fuel);
  await at.title("The receipt is missing here");
  await at.context.close();
}

// At the computer the message is copied. It names the receipt and no amount.
async function askAtTheDesk() {
  const at = await open(false, basic(writer, password), "Journal", ledger.ID, { permissions: ["clipboard-read", "clipboard-write"] }), { page, card, dialog } = at;
  await at.details(fuel);
  await at.title("The receipt is missing here");
  await card.getByRole("button", { name: "Attach receipt" }).waitFor();
  await at.press("Ask for the receipt");
  await at.title("The link is ready");
  const message = await at.message();
  assert.match(message, new RegExp("^We still need the receipt for “Fuel for the pump” \\(Brunner, 14/06/" + y + "\\)\\. Please open this link, .* The link works until \\d{1,2} \\w+ \\d{4}\\.\\n\\nhttp\\S+/beleg#[0-9a-f]{32}"));
  assert.doesNotMatch(message, /84[.,]60/);
  await card.getByText("This link opens only in your own network").waitFor();
  await fits(page, "#entry-dialog", "the message");
  await at.press("Copy message");
  await card.getByText("Copied. Paste the message where you want to send it.").waitFor();
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n"), message);
  // Left without "Done", the booking knows of its link all the same: nobody makes another by mistake.
  await dialog.locator(".entry-close").click();
  await at.details(fuel);
  await at.title("The receipt is asked for");
  await card.getByText(new RegExp("^" + writer + " made a link that works until ")).waitFor();
  // A new link takes the place of the one before.
  await at.press("New link");
  await at.title("The link is ready");
  const link = linkIn(await at.message());
  const before = await guest(linkIn(message));
  await before.is(over);
  await before.context.close();
  // Closed without a word, the request stands all the same.
  await dialog.locator(".entry-close").click();
  await at.context.close();
  return link;
}

// On the phone of whoever has the receipt: which one it is, a photo, a note, sent.
async function send(link) {
  const at = await guest(link), { page } = at;
  await at.is("Fuel for the pump");
  await page.getByText("Brunner · 14/06/" + y).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /84[.,]60/);
  await fits(page, "body", "the page behind the link");
  const [camera] = await Promise.all([page.waitForEvent("filechooser"), page.getByText("Photograph a receipt", { exact: true }).click()]);
  assert.equal(await camera.element().getAttribute("capture"), "environment");
  await camera.setFiles(await photo("#eeeeee"));
  const picture = page.getByRole("img", { name: "The photo you chose" });
  await picture.waitFor();
  assert.equal(await page.getByText("Photograph a receipt", { exact: true }).isVisible(), false);
  await fits(page, "body", "the photo chosen");
  await page.getByRole("button", { name: "Choose again" }).click();
  assert.equal(await picture.isVisible(), false);
  // What is no receipt says so and can be chosen anew.
  await at.file.setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("no PDF") });
  await page.getByText("Attach a PDF, JPEG or PNG file of up to 4 MiB.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Send the receipt" }).isVisible(), false);
  const paper = await photo("#dddddd");
  await at.file.setInputFiles(paper);
  await picture.waitFor();
  await page.getByLabel("Note if you like").fill("  Two cans ");
  // Without a network nothing is lost: it goes with the next try. Nor where the connection stays open and says nothing any more.
  const button = page.getByRole("button", { name: "Send the receipt" }), told = page.locator("#why").getByText("The server cannot be reached. Check the connection and try again.");
  await page.clock.install();
  for (const answer of [(r) => r.abort(), () => {}]) {
    await page.route("**/api/receipt-link", answer);
    await button.click();
    if (answer.length === 0) {
      await page.getByRole("button", { name: "Sending…" }).waitFor();
      assert.equal(await told.count(), 0);
      await page.clock.fastForward("10:00");
    }
    await told.waitFor();
    assert.ok(await picture.isVisible());
    await page.unroute("**/api/receipt-link");
  }
  await button.click();
  await at.is(thanks);
  await fits(page, "body", "the thanks");
  await page.reload();
  await at.is(thanks);
  // The secret of the link went to no server, and nothing else was asked of this one.
  assert.ok(at.asked.every((url) => !url.includes(link.split("#")[1])), "the secret stays in the browser");
  assert.deepEqual([...new Set(at.asked.map((url) => new URL(url).pathname).filter((path) => path.startsWith("/api/")))].sort(), ["/api/appearance/style", "/api/receipt-link"]);
  await at.context.close();
}

// Its arrival shows on the overview of every workspace, and leads to the booking.
async function accept(link) {
  const at = await open(true, basic(writer, password), "Veranstaltungen", event.ID), { page, card, dialog } = at;
  assert.match(await at.came.textContent(), /1 requested receipt has arrived\s*Look at it and accept it/);
  // It is none of those that wait for a booking.
  assert.equal(await page.locator('.task[data-act="bookReceipts"]').count(), 0);
  await at.came.click();
  await at.title("The receipt has arrived");
  await dialog.getByText("Fuel for the pump", { exact: true }).first().waitFor();
  await card.getByRole("img", { name: "Photo of the receipt" }).waitFor();
  await card.getByText("Two cans", { exact: true }).waitFor();
  await fits(page, "#entry-dialog", "the receipt that came");
  // Closing the year names it, as long as it is not accepted.
  const closing = await open(false, admin, "Perioden");
  await closing.page.getByRole("button", { name: "Close fiscal year" }).first().click();
  await closing.dialog.getByText("A closed workspace takes no receipts: accept first what belongs here.").waitFor();
  await closing.context.close();
  await at.press("Accept receipt");
  await dialog.getByText("The receipt is attached.").waitFor();
  const [receipt] = await receiptsOf(fuel);
  assert.deepEqual([receipt.Data.Label, receipt.Data.Date, receipt.Data.Filename], ["Fuel for the pump", y + "-06-14", "IMG_0412.jpg"]);
  assert.equal(await card.count(), 0);
  await dialog.getByRole("link", { name: "Open receipt" }).waitFor();
  await dialog.locator(".entry-close").click();
  // The focus is back on the booking in the list.
  assert.equal(await page.evaluate(() => document.activeElement.dataset.bookingDetail), fuel);
  await at.go("Veranstaltungen");
  assert.equal(await at.came.count(), 0);
  await at.context.close();
  const late = await guest(link);
  await late.is(over);
  await late.context.close();
}

// A phone passes the message on to another app. What comes can be the wrong paper, and a request can be taken back.
async function refuse() {
  const at = await open(true, basic(writer, password), "Journal", ledger.ID, { shares: true }), { page, card, ask, dialog } = at;
  await at.details(paint);
  // One's own photo needs no further tap: the camera opens over the form.
  await Promise.all([page.waitForEvent("filechooser"), at.press("Photograph it yourself")]);
  await dialog.locator("#record").waitFor();
  await dialog.locator(".entry-close").click();
  await at.details(paint);
  await at.press("Ask for the receipt");
  await at.title("The link is ready");
  const edited = "Hello,\n\n" + (await at.message());
  await card.getByLabel("Message with the link").fill(edited);
  await at.press("Send message");
  await at.title("The receipt is asked for");
  assert.deepEqual(await page.evaluate(() => window.shared), { text: edited });
  const link = linkIn(edited), other = await guest(link, false);
  await other.is("Paint for the gate");
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  await other.file.setInputFiles({ name: "bill.pdf", mimeType: "application/pdf", buffer: pdf });
  await other.page.locator("#chosen").getByText("bill.pdf").waitFor();
  // By keyboard another file is at hand: a computer shows no way to a camera.
  await other.page.getByRole("button", { name: "Choose again" }).press("Enter");
  assert.equal(await other.page.evaluate(() => document.activeElement.accept.includes("pdf")), true);
  await other.file.setInputFiles({ name: "bill.pdf", mimeType: "application/pdf", buffer: pdf });
  await other.page.locator("#chosen").getByText("bill.pdf").waitFor();
  await other.page.getByRole("button", { name: "Send the receipt" }).click();
  await other.is(thanks);
  // The page does not know of it yet: taking the request back shows what came instead.
  await at.press("Withdraw request");
  await ask.getByRole("button", { name: "Withdraw request" }).click();
  await at.title("The receipt has arrived");
  await dialog.getByText("The receipt has arrived. Look at it first.").waitFor();
  // What reads its pages ends with the details, whether they are closed or show something else.
  const readers = async (n) => {
    for (let i = 0; page.workers().length !== n; i++) {
      assert.ok(i < 50, page.workers().length + " programs read a receipt, not " + n);
      await page.waitForTimeout(100);
    }
  };
  await card.getByRole("img", { name: "Page 1 of 1" }).waitFor();
  await readers(1);
  await dialog.locator(".entry-close").click();
  await readers(0);
  await at.details(paint);
  await card.getByRole("img", { name: "Page 1 of 1" }).waitFor();
  await readers(1);
  await at.press("Not this receipt");
  await ask.getByRole("button", { name: "Delete receipt" }).click();
  await at.title("The receipt is missing here");
  await readers(0);
  assert.deepEqual([await receiptsOf(paint), await call("waiting-receipts")], [[], []]);
  await other.page.reload();
  await other.is(over);
  await other.context.close();
  // Withdrawn before anything came.
  await at.press("Ask for the receipt");
  await at.title("The link is ready");
  const second = await guest(linkIn(await at.message()));
  await second.is("Paint for the gate");
  await at.press("Done");
  await at.press("Withdraw request");
  await ask.getByRole("button", { name: "Withdraw request" }).click();
  await at.title("The receipt is missing here");
  await second.page.reload();
  await second.is(over);
  await second.context.close();
  await at.context.close();
}

// Found among the expenses without a document, a booking is none of them any more once its receipt is accepted. Its details say so.
async function acceptFound() {
  const { Secret } = await call("receipt-requests", { Event: ledger.ID, Booking: screws }), sender = await guest(base + "/beleg#" + Secret);
  await sender.is("Screws");
  await sender.file.setInputFiles(await photo("#bbbbbb", "screws.jpg"));
  await sender.page.getByRole("button", { name: "Send the receipt" }).click();
  await sender.is(thanks);
  await sender.context.close();
  const at = await open(false, basic(writer, password)), { page, dialog } = at;
  await page.getByRole("button", { name: "Expenses without a document", exact: true }).click();
  await at.details(screws);
  await at.press("Accept receipt");
  await dialog.getByText("The receipt is attached.").waitFor();
  await dialog.getByRole("link", { name: "Open receipt" }).waitFor();
  assert.equal(await page.locator('article [data-booking-detail="' + screws + '"]').count(), 0);
  await dialog.locator(".entry-close").click();
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "ARTICLE");
  await at.context.close();
}

// Whoever only reads the books asks for nothing. The page behind a link is German unless another language was chosen here.
async function others() {
  const at = await open(false, basic(reader, password));
  await at.details(rope);
  assert.equal(await at.card.count(), 0);
  await at.context.close();
  const { Secret } = await call("receipt-requests", { Event: ledger.ID, Booking: rope }), link = base + "/beleg#" + Secret;
  const german = await device(true);
  await german.addInitScript(() => localStorage.setItem("bonfire-language", "de"));
  const page = await watched(german);
  await page.goto(link);
  await page.getByText("bittet um einen Beleg").waitFor();
  await page.getByText("Beleg fotografieren", { exact: true }).waitFor();
  // Without a name the day stands alone.
  assert.equal((await page.locator("#wanted > h1 + p").textContent()).trim(), "14.06." + y);
  assert.equal(await page.title(), "Beleg senden");
  await german.close();
  return link;
}

// Switched off again, no link works, and what has come stays with the receipts that wait for a booking.
async function switchOff(link) {
  const sender = await guest(link);
  await sender.is("Ropes");
  await sender.file.setInputFiles(await photo("#cccccc", "ropes.jpg"));
  await sender.page.getByRole("button", { name: "Send the receipt" }).click();
  await sender.is(thanks);
  const unanswered = await call("receipt-requests", { Event: ledger.ID, Booking: paint });
  const at = await open(false, admin, "Übersicht"), { page } = at;
  await at.came.waitFor();
  await at.go("Benutzer");
  await page.getByRole("button", { name: "Sign-in policy" }).click();
  const form = page.locator(".receipt-links");
  await form.getByRole("radio", { name: /^Off/ }).check();
  await form.getByText("Links that were sent stop working. What has arrived stays with the receipts that wait for a booking.").waitFor();
  await form.getByLabel("Your current password").fill(testPassword());
  await form.getByRole("button", { name: "Save" }).click();
  await page.getByText("Saved. Links that were sent no longer work.").waitFor();
  await at.go("Übersicht");
  assert.match(await page.locator('.task[data-act="bookReceipts"]').textContent(), /1 receipt is waiting for its booking/);
  assert.equal(await at.came.count(), 0);
  await at.context.close();
  await sender.page.reload();
  await sender.is(over);
  await sender.page.goto("about:blank");
  await sender.page.goto(base + "/beleg#" + unanswered.Secret);
  await sender.is(over);
  await sender.context.close();
}

await switchOn();
const link = await askAtTheDesk();
await send(link);
await accept(link);
await refuse();
await acceptFound();
await switchOff(await others());
await clear();
assert.deepEqual(problems, []);
await browser.close();
console.log("Verified receipts asked for by link: the switch, the message, the page without an account, accepting, refusing and taking back.");
