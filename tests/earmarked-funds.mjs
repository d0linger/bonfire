// Money given for a purpose, and how much of the balance is free to spend: the card on the overview of the year that runs,
// the list behind it, on a computer and on a phone. The list is the installation's own, so what was there before stays, and
// each run takes off what it noted. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { bookState } from "../web/workplace.js";
import { eur } from "../web/domain.js";
import { freeMoney } from "../web/free-money.js";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 6), plain = (text) => text.replace(/\s+/g, " ").trim();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const begun = async () => (await call("years")).filter(({ Starts }) => Starts <= today).sort((a, b) => b.Starts.localeCompare(a.Starts))[0];
// The year that runs, or one of its own where none has begun.
const year = (await begun()) || (await call("years", { Name: "Running " + tag, Starts: today.slice(0, 4) + "-01-01", Ends: today.slice(0, 4) + "-12-31" }));
const spaces = await call("events?year=" + year.ID), ledger = spaces.find((e) => e.General), read = () => call("online?event=" + ledger.ID, {});
const keep = (body) => call("events/earmarked", { Event: ledger.ID, ...body });
let state = await read();
assert.ok(Array.isArray(state.earmarked), "the open cashbook of the running year keeps the list");
if (bookState(ledger, state.entries, state.entries, null).reconciliation.book_balance_cents == null)
  await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "opening", Target: randomUUID(), Base: 0, Data: { Date: ledger.Starts, Label: "Opening balance", Amount: 100000 } }] });
// What an interrupted run of this test left: its names end with the run's own mark.
for (const fund of state.earmarked.filter(({ Purpose }) => /^Synthetic (spreader|camp) [0-9a-f]{6}$/.test(Purpose))) await keep({ ...fund, Since: undefined, Gone: true });
const before = (await read()).earmarked.length;
// What the page is to show, from the workspace as the server has it.
const expected = async () => {
  state = await read();
  return freeMoney(state.entries, bookState(ledger, state.entries, state.entries, null).reconciliation.book_balance_cents, state.earmarked);
};
const said = (cents) => plain(eur(cents));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(size, authorization = admin) {
  const context = await browser.newContext(size);
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), card = page.locator("#free-money");
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  return {
    context, page, dialog, card, settled, form: dialog.locator("#earmarked-fund"),
    async visit(name = "Übersicht", space = ledger) {
      await page.goto("about:blank");
      await page.goto(base + "/#" + encodeURIComponent(name) + "/" + year.ID + "/" + space.ID);
      await settled();
    },
    async accessible(what) {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
    async done(text) {
      await page.waitForFunction((wanted) => !document.querySelector("dialog[open]") && document.querySelector("#confirmation").textContent === wanted, text);
      await settled();
    },
    // From the line of the card to the list, which is there once its script has run.
    async list() {
      await card.getByRole("button", { name: /Given for a purpose/ }).click();
      await dialog.locator(".fund-lines").waitFor();
    },
    lines: async () => (await dialog.locator(".fund-lines li").allInnerTexts()).map(plain),
  };
}
const saved = "Saved. The overview does not count this money as free.", off = "Taken off the list. The balance stays as it is.";
const spreader = "Synthetic spreader " + tag, camp = "Synthetic camp " + tag, listed = (amount, purpose) => purpose + " " + amount + " Noted on " + today.split("-").reverse().join("/");
try {
  const desk = await open({ viewport: { width: 1280, height: 900 } }), { page, dialog, card, form } = desk;
  await desk.visit();
  const way = page.locator('[data-act="earmarked"]');
  assert.equal(await way.count(), 1);
  await way.click();
  // Where nothing is kept yet, the form is there at once.
  if (before) await dialog.getByRole("button", { name: "Add another amount" }).click();
  await form.waitFor();
  assert.deepEqual([await dialog.locator("h2").innerText(), await page.evaluate(() => document.activeElement.name)], ["Money with a purpose", "Purpose"]);
  await desk.accessible("the form");
  await form.locator("[name=Purpose]").fill(spreader);
  await form.locator("[name=Amount]").fill("0");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.locator(".entry-error").filter({ hasText: "Enter an amount greater than zero." }).waitFor();
  await form.locator("[name=Amount]").fill("2+3");
  await form.locator("[name=Amount]").press("Enter");
  await desk.done(saved);
  let money = await expected();
  assert.equal(state.earmarked.at(-1).Amount, 500);
  // The card stands at the top of the right column, above the months, and its figures are those of the books.
  const shown = plain(await card.innerText());
  assert.ok(shown.startsWith("How much of it is free ") && shown.includes("Given for a purpose ") && shown.includes("− " + said(money.tied)) && shown.includes("Free to spend " + said(money.free)), shown);
  assert.equal(await card.evaluate((e) => !e.previousElementSibling && e.parentElement.parentElement.matches(".board")), true);
  await desk.accessible("the overview");

  // The line of the card leads to the list. What somebody else changed meanwhile is refused, and the list shows it.
  await desk.list();
  assert.deepEqual((await desk.lines()).slice(before), [listed("€ 5,00", spreader)]);
  await dialog.getByRole("button", { name: "Add another amount" }).click();
  await form.locator("[name=Purpose]").fill(camp);
  await form.locator("[name=Amount]").fill("1,50");
  // While it is on its way, the way back does nothing: the answer would close what was opened next.
  let letThrough;
  const waits = new Promise((done) => (letThrough = done));
  await page.route("**/api/events/earmarked", async (route) => { await waits; await route.continue(); }, { times: 1 });
  await form.locator("[name=Amount]").press("Enter");
  await form.getByRole("button", { name: "Back" }).click();
  assert.equal(await form.isVisible(), true);
  letThrough();
  await desk.done(saved);
  await desk.list();
  await desk.accessible("the list");
  await dialog.locator(".booking-line").filter({ hasText: spreader }).click();
  assert.deepEqual([await form.locator("[name=Purpose]").inputValue(), await form.locator("[name=Amount]").inputValue()], [spreader, "5,00"]);
  const { ID } = state.earmarked.find(({ Purpose }) => Purpose === spreader);
  await keep({ ID, Purpose: spreader, Amount: 700, Revision: 1 });
  await form.locator("[name=Amount]").fill("6");
  await form.locator("[name=Amount]").press("Enter");
  await dialog.locator(".entry-error").filter({ hasText: "This was changed in the meantime. Look at it again." }).waitFor();
  assert.deepEqual((await desk.lines()).slice(before), [listed("€ 7,00", spreader), listed("€ 1,50", camp)]);
  await dialog.locator(".booking-line").filter({ hasText: spreader }).click();
  await form.getByRole("button", { name: "Back" }).click();
  await dialog.locator(".booking-line").filter({ hasText: camp }).click();
  // Taking it off asks first.
  const question = page.locator(".confirm-step");
  await form.getByRole("button", { name: "Take off the list" }).click();
  assert.ok(plain(await question.innerText()).includes("€ 1,50 for " + camp + " counts as free again. The balance stays as it is."));
  await question.getByRole("button", { name: "Cancel" }).click();
  await form.getByRole("button", { name: "Take off the list" }).click();
  await question.getByRole("button", { name: "Take off the list" }).click();
  await desk.done(off);
  money = await expected();
  assert.deepEqual([state.earmarked.length, plain(await card.innerText()).includes("Free to spend " + said(money.free))], [before + 1, true]);

  // The search leads there too, also from an event of the year.
  const fair = spaces.find((e) => !e.General && !e.Closed);
  for (const [name, space] of [["Journal", ledger], ...(fair ? [["Zahlungen", fair]] : [])]) {
    await desk.visit(name, space);
    await page.keyboard.press("Control+K");
    await dialog.locator("#global-search [name=query]").fill("zweckgebunden");
    await dialog.locator(".search-places .task").filter({ hasText: "Money with a purpose" }).click();
    await dialog.locator(".fund-lines").waitFor();
    assert.ok(decodeURIComponent(page.url()).endsWith("#Übersicht/" + year.ID + "/" + ledger.ID), page.url());
    await dialog.locator('.actions [data-act="cancel"]').click();
  }
  await desk.context.close();

  // On a phone the card stands right below the four figures.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.visit();
  assert.ok(await phone.card.evaluate((e) => e.previousElementSibling.matches(".kpis.short, .kpi-note")));
  await phone.accessible("the phone's overview");
  await phone.list();
  await phone.accessible("the phone's list");
  await phone.dialog.locator(".booking-line").filter({ hasText: spreader }).click();
  await phone.form.waitFor();
  await phone.accessible("the phone's form");
  await phone.form.getByRole("button", { name: "Take off the list" }).click();
  await phone.page.locator(".confirm-step").getByRole("button", { name: "Take off the list" }).click();
  await phone.done(off);
  money = await expected();
  // The card goes with the last amount that is taken off the balance; the way to the list stays.
  assert.deepEqual([await phone.card.count(), await phone.page.locator('[data-act="earmarked"]').count(), state.earmarked.length], [money.taken ? 1 : 0, 1, before]);
  await phone.context.close();

  // Who only reads is not told of it.
  const login = "funds-" + tag + "@example.invalid", password = randomUUID() + randomUUID();
  await createUser(admin, { Name: login, Password: password, Role: "Read", Event: ledger.ID });
  const reader = await open({ viewport: { width: 1280, height: 900 } }, basic(login, password));
  await reader.visit();
  assert.deepEqual([await reader.card.count(), await reader.page.locator('[data-act="earmarked"]').count()], [0, 0]);
  await reader.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS what is free to spend, and money kept for a purpose");
} finally {
  await browser.close();
}
