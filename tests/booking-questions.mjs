// The cash auditors: an administrator gives them an account that reads a whole fiscal year and ends by itself. They ask
// about a booking in its details or while they check the receipts, and the answer of who keeps the books stands beside the
// booking. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { testPassword } from "./test-password.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, [y] = await unusedYears(call, 2101, 2165);
const year = await call("years", { Name: "Audited " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const fair = await call("events", { Name: "Audited fair " + y, Year: year.ID, Starts: y + "-06-01", Ends: y + "-06-02" });
for (const space of [ledger, fair]) await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": space.ID });
const tag = randomUUID().slice(0, 8), password = "Questions about " + tag, writer = "Keeps" + tag, reader = "Reads" + tag, auditor = "Audits" + tag;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
let days = 0;
const spend = async (space, Label, Amount) => {
  const ID = randomUUID();
  await call("online?event=" + space.ID, { Ops: [{ ID: randomUUID(), Target: ID, Kind: "expense", Base: 0, Data: { Label: Label + " " + tag, Amount, Date: y + "-06-" + String(++days).padStart(2, "0"), Method: "", Fields: {} } }] });
  return ID;
};
// The list and the receipt check start with the latest: paint, ropes, soap.
const soap = await spend(ledger, "Soap", 3680), tent = await spend(fair, "Tent", 9900), ropes = await spend(ledger, "Ropes", 2150), paint = await spend(ledger, "Paint", 1290);
// What waits is counted over all workspaces. A test that failed before may have left a question behind.
for (const { Event, Booking } of (await call("online?event=" + ledger.ID, {})).asked) await call("events/questions", { Event, Booking, ID: randomUUID(), Text: "Left over from an earlier test." });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
// before: what the browser of an earlier visit kept, as the marks of the receipt check.
async function open(phone, name, before = undefined) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: phone, hasTouch: phone, storageState: before });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: name === admin ? admin : basic(name, password) } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  const at = {
    context, page, dialog, settled, talk: dialog.locator(".booking-questions"), todo: page.locator('#to-do [data-act="askedBooking"]'),
    go: async (to, space = ledger) => {
      await page.goto("about:blank");
      await page.goto(base + "/#" + encodeURIComponent(to) + "/" + year.ID + "/" + space.ID);
      await settled();
    },
    details: async (booking) => {
      await page.locator('article [data-booking-detail="' + booking + '"]').first().click();
      await dialog.locator("h3").getByText("Supporting documents").waitFor();
    },
    close: () => dialog.locator(".entry-close").click(),
    press: (button) => at.talk.getByRole("button", { name: button, exact: true }).click(),
    said: (text) => dialog.locator(".entry-status").getByText(text, { exact: true }).waitFor(),
    messages: async () => (await at.talk.locator(".message").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").replace(/, \d\d:\d\d/, "")),
    // The messages' title has the focus, so that whoever cannot see them is told.
    titled: () => page.waitForFunction(() => document.activeElement?.closest(".booking-questions") && document.activeElement.tagName === "H3"),
    fits: async (where, what) => {
      const report = await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
  return at;
}

// The account: what its role may do, the day it ends, and the cashbook for the whole year.
async function account() {
  const at = await open(false, admin), { page, context } = at, form = page.locator("dialog.account-editor form");
  await at.go("Benutzer");
  await page.getByRole("button", { name: "Create user" }).click();
  const role = form.locator("[name=Role]"), until = form.locator("[name=Until]"), grants = form.locator(".account-grants label");
  const offered = (space) => grants.filter({ has: page.locator('[value="' + space.ID + '"]') });
  assert.deepEqual([await until.isDisabled(), await form.getByText("records, approves and closes").count()], [true, 1]);
  await form.locator(".account-grants details").evaluateAll((all) => all.forEach((one) => { one.open = true; }));
  // Whoever reads gets single workspaces.
  await role.selectOption("Read");
  assert.deepEqual([await until.isDisabled(), await until.inputValue(), await offered(fair).isVisible(), await offered(ledger).isVisible()], [false, "", true, true]);
  await role.selectOption("Audit");
  const ends = await until.inputValue(), days = (Date.parse(ends) - Date.now()) / 86400000;
  assert.ok(days > 88 && days < 92, "it ends on " + ends);
  assert.deepEqual([await offered(fair).isVisible(), await offered(ledger).isVisible()], [false, true]);
  await form.getByText("also one created later").waitFor();
  await offered(ledger).locator("input").check();
  await form.locator("[name=Login]").fill(auditor);
  await form.locator("[name=Password]").fill(password);
  await form.locator("[name=MustChange]").uncheck();
  await form.locator("[name=Reason]").fill("Audit of the year");
  await form.locator("[name=CurrentPassword]").fill(testPassword());
  await at.fits("dialog.account-editor", "the account");
  await form.getByRole("button", { name: "Create user" }).click();
  await page.getByText("Changes saved.").waitFor();
  await page.locator('[data-account-id="' + auditor + '"]').click();
  await page.locator("dialog.account-editor").getByText("Audited " + y + " with all events").waitFor();
  const stored = async (ID) => (({ Role, Until, Events, Label }) => [Role, Until, Events, Label])((await call("admin/users")).users.find((user) => user.ID === ID));
  assert.deepEqual(await stored(auditor), ["Audit", ends, [ledger.ID], ""]);
  // One with a single event keeps it when something else is changed: what is ticked stays in sight.
  const single = "Single" + tag;
  await createUser(admin, { Name: single, Password: password, Role: "Read", Event: fair.ID });
  await at.go("Benutzer");
  await page.locator('[data-account-id="' + single + '"]').click();
  await page.getByRole("button", { name: "Edit account" }).click();
  await role.selectOption("Audit");
  assert.deepEqual([await offered(fair).isVisible(), await offered(fair).locator("input").isChecked(), await offered(ledger).isVisible()], [true, true, true]);
  await form.locator("[name=Label]").fill("One event");
  await form.locator("[name=Reason]").fill("Audit of an event");
  await form.locator("[name=CurrentPassword]").fill(testPassword());
  await form.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Changes saved.").waitFor();
  assert.deepEqual(await stored(single), ["Audit", "", [fair.ID], "One event"]);
  await context.close();
}

// Holds a request back until it is released.
function held() {
  let release;
  const waits = new Promise((done) => (release = done));
  return { release, route: async (route) => (await waits, route.continue()) };
}

// The auditor asks in the details of a booking, takes a question back, and asks while checking the receipts.
async function ask() {
  const at = await open(false, auditor), { page, context, dialog, talk } = at;
  await at.go("Übersicht");
  assert.equal(await at.todo.count(), 0);
  await page.locator("nav").getByRole("link", { name: "Reports" }).first().click();
  await page.locator("[data-assembly-report]").waitFor();
  // Reporting the donations is for who keeps the books.
  assert.equal(await page.locator('[data-act="donationReport"]').count(), 0);
  await at.go("Journal");
  assert.equal(await page.locator('[data-act="focusEntry"]').count(), 0);
  await at.details(soap);
  await dialog.locator("h3").getByText("History").waitFor();
  await at.press("Ask a question");
  await talk.locator("textarea").fill("What is this?");
  await at.fits("#entry-dialog", "the question");
  await at.press("Cancel");
  await at.press("Ask a question");
  await talk.locator("textarea").fill("What is this?");
  await at.press("Send to the cashier");
  await at.said("The question is sent.");
  assert.deepEqual(await at.messages(), ["What is this? Sent to the cashier · today"]);
  await at.titled();
  await at.press("Take back");
  await at.said("The question is taken back.");
  assert.deepEqual(await at.messages(), []);
  await at.press("Ask a question");
  await talk.locator("textarea").fill("What was it for?\nThe receipt does not say.");
  await at.press("Send to the cashier");
  await at.said("The question is sent.");
  await at.close();

  await listAction(page, "checkReceipts");
  const title = dialog.locator(".check-booking strong").first(), main = dialog.locator('[data-check="done"]'), query = dialog.getByRole("textbox", { name: "Query" }), count = dialog.locator(".check-count");
  // The booking already asked about is a query that waits for its answer.
  assert.deepEqual([await title.textContent(), await count.textContent()], ["Paint " + tag, "0 of 3 checked · 1 query"]);
  await page.keyboard.press("Enter");
  await query.fill("How long is it?");
  const does = async () => (await main.innerText()).replace(/\s+/g, " ").trim();
  assert.equal(await does(), "Send query and next ›");
  // What is typed while it is on its way is the next query, and the booking stays.
  const sent = held();
  await page.route("**/api/events/questions", sent.route, { times: 1 });
  await main.click();
  await query.fill("Who uses it?");
  sent.release();
  await talk.getByText("How long is it?").waitFor();
  assert.deepEqual([await title.textContent(), await query.inputValue(), await does()], ["Ropes " + tag, "Who uses it?", "Send query and next ›"]);
  await query.fill("");
  assert.equal(await does(), "Next ›");
  await main.click();
  await title.getByText("Soap " + tag).waitFor();
  assert.deepEqual([await count.textContent(), await does(), (await at.messages())[0]], ["1 of 3 checked · 2 queries", "Next ›", "What was it for? The receipt does not say. Sent to the cashier · today"]);
  // What was typed and not sent is offered at the end.
  await query.fill("And who bought it?");
  await page.getByRole("button", { name: "Next booking" }).click();
  await dialog.getByText("Not sent to the cashier yet").waitFor();
  await at.fits("#entry-dialog", "the end of the check");
  await dialog.locator("[data-check-show]").first().click();
  await query.fill("Who measured it?");
  for (let n = 0; n < 2; n++) await page.getByRole("button", { name: "Next booking" }).click();
  // One of two gets there: the page says which one is left, and offers it again.
  let asked = 0;
  await page.route("**/api/events/questions", (route) => (++asked === 2 ? route.abort() : route.continue()), { times: 2 });
  await dialog.getByRole("button", { name: "Send 2 queries" }).click();
  await dialog.getByRole("button", { name: "Send 1 query" }).waitFor();
  const wrong = dialog.locator(".entry-error");
  assert.notEqual(await wrong.textContent(), "");
  assert.deepEqual([asked, await dialog.getByText("Not sent to the cashier yet").count(), await page.evaluate(() => document.activeElement.textContent)], [2, 1, "Send 1 query"]);
  await dialog.getByRole("button", { name: "Send 1 query" }).click();
  await dialog.getByText("Not sent to the cashier yet").waitFor({ state: "detached" });
  assert.deepEqual([await dialog.locator(".check-query").allInnerTexts(), await dialog.getByText("All bookings looked at").count(), await page.evaluate(() => document.activeElement.textContent)], [["Who measured it?", "And who bought it?"], 1, "Close"]);
  assert.equal(await wrong.textContent(), "", "what went wrong before is settled");
  await main.click();
  // An event of the year, created before or after the account, is open as well.
  await at.go("Zahlungen", fair);
  await at.details(tent);
  await at.press("Ask a question");
  // The answer gets lost, but not the question: put another way, it is a further one.
  await page.route("**/api/events/questions", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await talk.locator("textarea").fill("Whose tent?");
  await at.press("Send to the cashier");
  await wrong.filter({ hasText: /./ }).waitFor();
  await talk.locator("textarea").fill("Whose tent is it?");
  await at.press("Send to the cashier");
  await at.said("The question is sent.");
  assert.deepEqual(await at.messages(), ["Whose tent? Sent to the cashier · today", "Whose tent is it? Sent to the cashier · today"]);
  const kept = await context.storageState();
  await context.close();
  return kept;
}

// Corrected while its question waits, a booking comes up for checking once more, and the question stays open.
async function correct(before) {
  const { Revision, Data } = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === soap);
  await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Target: soap, Kind: "expense", Base: Revision, Data: { ...Data, Amount: 3780, Note: "Read wrongly" } }] });
  const at = await open(false, auditor, before), { page, context, dialog } = at;
  await at.go("Journal");
  await listAction(page, "checkReceipts");
  await dialog.getByText("Changed since your query").waitFor();
  assert.deepEqual([await dialog.locator(".check-booking strong").first().textContent(), await dialog.locator(".check-count").textContent()], ["Soap " + tag, "1 of 3 checked · 2 queries"]);
  await page.keyboard.press("Enter");
  await dialog.getByText("All bookings looked at").waitFor();
  await at.close();
  await dialog.waitFor({ state: "hidden" });
  await listAction(page, "checkReceipts");
  await dialog.getByText("All bookings looked at").waitFor();
  const kept = await context.storageState();
  await context.close();
  return kept;
}

// Taken back while it is being answered: what was typed stays, to be copied.
async function refuse() {
  const asks = await onlineClient(basic(auditor, password)), question = { Event: ledger.ID, Booking: paint, ID: randomUUID() };
  await asks("events/questions", { ...question, Text: "Which colour?" });
  const at = await open(false, writer), { page, context, dialog, talk } = at, field = talk.getByRole("textbox", { name: "Your answer" });
  await at.go("Journal");
  await at.details(paint);
  await field.fill("White.");
  await asks("events/questions", { ...question, Gone: true });
  const sent = held();
  await page.route("**/api/events/questions", sent.route, { times: 1 });
  await at.press("Send answer");
  // Nothing is typed into what is on its way.
  await page.waitForFunction(() => document.querySelector(".booking-questions textarea").readOnly);
  sent.release();
  await dialog.locator(".entry-error").getByText("This question was taken back meanwhile.").waitFor();
  assert.deepEqual([await field.inputValue(), await field.isEditable()], ["White.", true]);
  await context.close();
}

// Who keeps the books finds the questions on the overview, whichever workspace is open, and answers one after the other.
async function answer() {
  const at = await open(true, writer), { page, context, talk, dialog } = at;
  await at.go("Übersicht", fair);
  assert.match(await at.todo.innerText(), new RegExp("3 questions of the auditors\\s+Ropes " + tag + ", Soap " + tag + ", Tent " + tag));
  await at.todo.click();
  await at.titled();
  assert.deepEqual([(await at.messages())[0], await dialog.locator(".booking-head, .panel-head").first().isVisible()], ["How long is it? " + auditor + " · today", true]);
  await at.fits("#entry-dialog", "the answer");
  await talk.getByRole("textbox", { name: "Your answer" }).fill("Thirty metres.");
  await at.press("Send answer");
  await at.said("The answer is sent.");
  assert.deepEqual((await at.messages()).at(-1), writer + " · today Thirty metres.");
  await at.press("Next question");
  await talk.getByText("And who bought it?").waitFor();
  await talk.getByRole("textbox", { name: "Your answer" }).fill("The youth group.");
  await at.press("Send answer");
  await at.said("The answer is sent.");
  await at.press("Add to the answer");
  await talk.locator("textarea").fill("For cleaning the hall.");
  await at.press("Send answer");
  await talk.getByText("For cleaning the hall.").waitFor();
  await at.close();
  await at.go("Übersicht", fair);
  assert.match(await at.todo.innerText(), new RegExp("1 question of the auditors\\s+Tent " + tag));
  // While checking the receipts the question stands at its booking too.
  await at.go("Zahlungen", fair);
  await listAction(page, "checkReceipts");
  await talk.getByRole("textbox", { name: "Your answer" }).fill("It is rented.");
  await at.press("Send answer");
  await talk.getByText("It is rented.").waitFor();
  await at.close();
  await at.go("Übersicht", fair);
  assert.equal(await at.todo.count(), 0);
  await context.close();
}

// The auditor reads the answers, and the bookings are up for checking again.
async function read(before) {
  const at = await open(false, auditor, before), { page, context, talk, dialog } = at;
  await at.go("Übersicht");
  assert.match(await at.todo.innerText(), /3 answers to your questions/);
  // Closed before it was shown, an answer is still to be read.
  await at.go("Journal");
  const loading = held(), loaded = page.waitForResponse("**/booking-questions.js*");
  await page.route("**/booking-questions.js*", loading.route, { times: 1 });
  await at.details(ropes);
  await at.close();
  await dialog.waitFor({ state: "hidden" });
  loading.release();
  await (await loaded).finished();
  await page.waitForTimeout(300);
  await at.go("Übersicht");
  assert.match(await at.todo.innerText(), /3 answers to your questions/);
  await at.todo.click();
  await talk.getByText("Thirty metres.").waitFor();
  await at.press("Next answer");
  await talk.getByText("For cleaning the hall.").waitFor();
  await at.close();
  // An answer counts as read once it was shown.
  await at.go("Übersicht");
  assert.match(await at.todo.innerText(), new RegExp("1 answer to your questions\\s+Tent " + tag));
  await at.go("Journal");
  await listAction(page, "checkReceipts");
  const title = dialog.locator(".check-booking strong").first();
  assert.equal(await title.textContent(), "Ropes " + tag);
  await dialog.getByText("Your question is answered").waitFor();
  await page.keyboard.press("Enter");
  await title.getByText("Soap " + tag).waitFor();
  await page.keyboard.press("Enter");
  await dialog.getByText("All bookings are checked").waitFor();
  await context.close();
}

// Whoever only reads sees none of it.
async function others() {
  const at = await open(false, reader), { page, context, dialog, talk } = at;
  await at.go("Journal");
  await at.details(soap);
  assert.deepEqual([await talk.count(), await dialog.locator("h3").getByText("History").count(), await page.locator("nav").getByRole("link", { name: "Reports" }).count()], [0, 0, 0]);
  await context.close();
}

try {
  await account();
  const kept = await correct(await ask());
  await refuse();
  await answer();
  await read(kept);
  await others();
  assert.deepEqual(errors, []);
  console.log("auditors' account and questions: ok");
} finally {
  await browser.close();
}
