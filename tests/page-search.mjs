// The search everywhere also finds the pages and what can be done there. Each of them opens from it: a dialog with the
// page's own button, while one that acts at once is only brought into view.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { allPlaces } from "../web/page-search.js";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, [y] = await unusedYears(call, 7100, 7890, 1), tag = randomUUID().slice(0, 6);
const day = (monthDay) => y + "-" + monthDay, op = (Kind, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data });
const year = await call("years", { Name: "Page search " + y, Starts: day("01-01"), Ends: day("12-31") }), ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
await call("online?event=" + ledger.ID, { Ops: [op("opening", { Date: day("01-01"), Label: "Opening balance", Amount: 50000 }), op("expense", { Date: day("02-03"), Label: "Ladder " + tag, Amount: 1250 }),
  op("period", { Date: day("01-01"), To: day("03-31"), Label: "First quarter" })] });
const account = await call("fire-accounts", { Action: "create", Name: "Till " + tag });
await call("fire-accounts", { Action: "link", ID: account.ID || account, Event: ledger.ID });
const fair = await call("events", { Name: "Fair " + tag, Year: year.ID, Starts: day("06-01"), Ends: day("06-02") });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(size, authorization = admin) {
  const context = await browser.newContext(size);
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setFixedTime(new Date(day("06-15") + "T12:00:00Z"));
  const visit = async (name, space = ledger) => {
    await page.goto("about:blank");
    await page.goto(base + "/#" + encodeURIComponent(name) + "/" + year.ID + "/" + space.ID);
    await page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  };
  const dialog = page.locator("#entry-dialog"), hit = (title) => dialog.locator(".search-places .task").filter({ has: page.locator("strong").getByText(title, { exact: true }) });
  // Types into the search as somebody would, and opens what it lists by that name.
  const look = async (query) => {
    await page.keyboard.press("Control+K");
    await dialog.locator("#global-search [name=query]").fill(query);
    await page.waitForFunction(() => { const text = document.querySelector(".search-summary")?.textContent; return text && text !== "Searching…"; });
  };
  const choose = async (title) => {
    if (!(await hit(title).isVisible())) await dialog.locator("[data-more-places]").click();
    await hit(title).click();
  };
  return { context, page, dialog, hit, look, choose, visit, place: async () => decodeURIComponent(new URL(page.url()).hash.slice(1)).split("/") };
}

try {
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.visit("Journal");
  await phone.page.locator('.topbar [data-act="globalSearch"]').click();
  await phone.dialog.locator("[name=query]").fill("counted money");
  await phone.hit("Check the cash").waitFor();
  await phone.dialog.getByText("No booking and no contact with “counted money”.", { exact: true }).waitFor();
  assert.equal(await phone.dialog.getByRole("button", { name: "Keyboard shortcuts" }).isVisible(), false, "A phone has no keyboard to press them on.");
  const report = await new AxeBuilder({ page: phone.page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), []);
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.hit("Check the cash").click();
  await phone.page.locator("#cash-check-form").waitFor();
  assert.deepEqual((await phone.place())[0], "Übersicht");
  await phone.context.close();

  // Every page and function of the general cashbook. None of them saves a file by itself.
  const desk = await open({ viewport: { width: 1360, height: 900 } }), { page, dialog } = desk, files = [];
  page.on("download", (file) => files.push(file.suggestedFilename()));
  await desk.visit("Journal");
  await page.keyboard.press("Control+K");
  await dialog.getByRole("button", { name: "Keyboard shortcuts" }).waitFor();
  await page.keyboard.press("Escape");
  const events = ["folder", "count", "statement", "drinks", "food", "guests"];
  // The money with a purpose is the running year's alone (tests/earmarked-funds.mjs).
  for (const place of allPlaces.filter(({ needs, doc }) => !["event", "audits", "running"].includes(needs) && !events.includes(doc))) {
    await desk.look(place.title);
    await desk.choose(place.title);
    try {
      // The report's button leads on to the donations, and the wallet list has an address of its own.
      const at = place.id === "report-donations" ? "Spenden" : place.page === "Wallet list" ? "Geldtaschenliste" : place.page;
      await page.waitForFunction((name) => decodeURIComponent(location.hash).startsWith("#" + name), at);
      if (place.press && place.id !== "report-donations") await page.waitForFunction(() => document.querySelector("dialog[open]:not(.search-dialog)"));
      if (place.show) await page.waitForFunction((selector) => document.activeElement?.matches(selector) && document.activeElement.getClientRects().length, place.show);
      if (place.doc) assert.equal(await page.locator("#documents [name=doc]:checked").inputValue(), place.doc);
    } catch (error) {
      throw new Error(place.id + " did not open from the search", { cause: error });
    }
    if (!place.press || place.id === "report-donations") assert.equal(await page.locator("dialog[open]").count(), 0, place.id);
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    await desk.visit("Journal");
  }
  assert.deepEqual(files, []);

  // From an event: what is the event's stays there, the rest belongs to the general cashbook.
  await desk.visit("Veranstaltungen", fair);
  await desk.look("wallets");
  await desk.choose("Wallets");
  await page.getByRole("button", { name: "Add wallet", exact: true }).waitFor();
  assert.deepEqual(await desk.place(), ["Geldtaschen", year.ID, fair.ID]);
  await desk.look("guest price list");
  await desk.choose("Guest price list");
  await page.locator("#documents").waitFor();
  assert.deepEqual([await desk.place(), await page.locator("#documents [name=doc]:checked").inputValue()], [["Dokumente", year.ID, fair.ID], "guests"]);
  await desk.look("counted money");
  await desk.choose("Check the cash");
  await page.locator("#cash-check-form").waitFor();
  assert.deepEqual(await desk.place(), ["Übersicht", year.ID, ledger.ID]);
  await page.keyboard.press("Escape");
  // The cash is checked as it is today, also where the overview shows a reporting period.
  const period = page.locator("[name=overview-period]"), checks = page.locator('[data-act="checkCash"]');
  await period.selectOption({ index: 1 });
  await checks.first().waitFor({ state: "detached" });
  await desk.look("counted money");
  await desk.choose("Check the cash");
  await page.locator("#cash-check-form").waitFor();
  assert.equal(await period.inputValue(), "");
  await page.keyboard.press("Escape");

  // Before a year begins there is nothing to check yet, and a closed event has no templates to change.
  await page.clock.setFixedTime(new Date(y - 1 + "-06-15T12:00:00Z"));
  for (const space of [ledger, fair]) {
    await desk.visit("Dokumente", space);
    await desk.look("counted money");
    assert.equal(await desk.hit("Check the cash").count(), 0);
  }
  const templates = async () => {
    await desk.look("documents");
    await desk.hit("Documents").waitFor();
    return desk.hit("Templates").count();
  };
  assert.equal(await templates(), 1);
  await call("online?event=" + fair.ID, { Action: "Abschluss" });
  await desk.visit("Dokumente", fair);
  assert.equal(await templates(), 0);
  // What is not there after all is said, instead of nothing happening.
  await desk.visit("Journal");
  await page.evaluate(() => {
    const drop = () => document.querySelector('[data-act="checkReceipts"]')?.remove();
    drop();
    new MutationObserver(drop).observe(document.querySelector("article"), { childList: true, subtree: true });
  });
  await desk.look("check receipts");
  await desk.choose("Check receipts");
  await page.getByText("This is not possible here at the moment.").waitFor({ timeout: 15000 });
  await desk.context.close();

  // An account that only reads is offered nothing it has not.
  const password = randomUUID();
  const as = async (Role, missing) => {
    const name = "page-" + Role.toLowerCase() + "-" + tag;
    await createUser(admin, { Name: name, Password: password, Role, Event: ledger.ID });
    const account = await open({ viewport: { width: 1360, height: 900 } }, basic(name, password));
    await account.visit("Journal");
    for (const query of missing) {
      await account.look(query);
      assert.equal(await account.dialog.locator(".search-places .task").count(), 0, query);
      await account.page.keyboard.press("Escape");
      await account.page.keyboard.press("Escape");
      await account.page.waitForFunction(() => !document.querySelector("dialog[open]"));
    }
    return account;
  };
  const reader = await as("Read", ["create user", "backup", "record transaction", "for the cash auditors", "check the cash", "ask about a booking"]);
  await reader.look("check receipts");
  await reader.choose("Check receipts");
  await reader.page.waitForFunction(() => document.querySelector("dialog[open]:not(.search-dialog)"));
  await reader.context.close();
  // An auditor finds the reports, and where to ask about a booking.
  const auditor = await as("Audit", ["create user", "record transaction", "check the cash", "plan the year"]);
  await auditor.look("ask about a booking");
  await auditor.choose("Ask about a booking");
  await auditor.page.waitForFunction(() => !document.querySelector("dialog[open]"));
  assert.equal((await auditor.place())[0], "Journal");
  await auditor.look("for the cash auditors");
  await auditor.choose("For the cash auditors");
  await auditor.page.waitForFunction(() => document.querySelector("dialog[open]:not(.search-dialog)"));
  await auditor.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS " + allPlaces.length + " pages and functions open from the search");
} finally {
  await browser.close();
}
