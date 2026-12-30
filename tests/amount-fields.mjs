// An amount field adds up what is typed into it: the result shows while
// typing and takes the sum's place once the field is left. An amount that can
// be read in two ways is asked about at the field and never saved. On a phone,
// whose number pad has no plus, the field has a key for it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear, openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const [first] = await unusedYears(call, 5200, 5600), day = first + "-03-09";
const year = await call("years", { Name: "Amounts " + first, Starts: first + "-01-01", Ends: first + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const mark = "Abacus" + randomUUID().slice(0, 6);
const stored = async (label) => (await call("online?event=" + ledger.ID, {})).entries.filter((r) => r.Data.Label === label).map((r) => r.Data.Amount);
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function open(language, viewport, phone = false) {
  const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone });
  if (language === "de") await context.addInitScript(() => localStorage.setItem("bonfire-language", "de"));
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await openSidebar(page);
  await chooseFiscalYear(page, year.ID);
  await openPage(page, language === "de" ? "Kassenbuch" : "Cashbook");
  return { context, page };
}
async function record(page, label) {
  await recordBooking(page);
  const form = page.locator("#record");
  await form.locator("[name=Label]").fill(label);
  await form.locator("[name=Date]").fill(day);
  return { form, amount: form.locator("[name=amount]"), note: form.locator(".amount-note") };
}
const saved = (page) => page.waitForFunction(() => !document.querySelector("#entry-dialog[open] #record"));
async function checkView(page, where) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the screen.");
  const report = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}
const compact = async (locator) => (await locator.innerText()).replace(/[\s\u00a0]+/g, " ").trim();

try {
  const { context, page } = await open("en", { width: 1360, height: 900 });
  // A sum: its result while typing, and in its place once the field is left.
  let { form, amount, note } = await record(page, mark + " sum");
  await amount.pressSequentially("12,50+7,90-2");
  assert.equal(await compact(note), "= € 18,40");
  assert.equal(await amount.inputValue(), "12,50+7,90-2");
  assert.equal(await form.locator(".amount-plus").isVisible(), false, "A computer shows the key for a plus.");
  await page.keyboard.press("Tab");
  assert.equal(await amount.inputValue(), "18,40");
  assert.equal(await compact(note), "12,50+7,90-2 = € 18,40");
  // The field keeps its name: neither the line nor the key joins it.
  assert.equal(await form.getByRole("textbox", { name: "Amount in EUR", exact: true }).count(), 1);
  await checkView(page, "A sum in the amount field");
  // Counted by denominations instead, the amount is no longer that sum.
  await form.locator("[name=withPieces]").check();
  await form.locator("[name=coin1000]").fill("3");
  assert.equal(await amount.inputValue(), "30,00");
  await note.waitFor({ state: "detached" });
  await form.locator("[name=withPieces]").uncheck();
  await amount.fill("0,10+0,20");
  // Enter saves what the field would hold once left.
  await page.keyboard.press("Enter");
  await saved(page);
  assert.deepEqual(await stored(mark + " sum"), [30]);

  // Copied from the bank, with the thousands set apart.
  ({ amount } = await record(page, mark + " copied"));
  await amount.fill("€ 1.234,56");
  await page.keyboard.press("Enter");
  await saved(page);
  assert.deepEqual(await stored(mark + " copied"), [123456]);

  // "1.234" is asked about: at the field, and again instead of saving.
  ({ form, amount, note } = await record(page, mark + " unclear"));
  const question = '"1.234" can be read in two ways. Write 1234 for whole euros, or an amount with two decimal places.';
  await amount.fill("1.234");
  assert.equal(await note.count(), 0, "The question disturbs the typing.");
  await page.keyboard.press("Tab");
  assert.equal(await note.innerText(), question);
  assert.equal(await amount.getAttribute("aria-invalid"), "true");
  assert.equal(await amount.evaluate((input) => document.getElementById(input.getAttribute("aria-describedby")).textContent), question);
  await checkView(page, "An amount in question");
  await button(page.getByRole("dialog"), "Save").click();
  await page.locator("#entry-error").getByText(question, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "amount");
  assert.deepEqual(await stored(mark + " unclear"), []);
  // The field names both lines that say so. Corrected, it names neither, and
  // the same slip once more is marked as the first one was.
  const said = () => amount.evaluate((input) => [input.getAttribute("aria-invalid"), ...(input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent.trim())]);
  assert.deepEqual(await said(), ["true", question, question]);
  await amount.fill("1234");
  assert.deepEqual(await said(), [null]);
  assert.equal(await note.count(), 0);
  await page.keyboard.press("Tab");
  await amount.fill("1.234");
  await page.keyboard.press("Tab");
  assert.deepEqual(await said(), ["true", question]);
  await amount.fill("1234");
  assert.deepEqual(await said(), [null]);
  await page.keyboard.press("Enter");
  await saved(page);
  assert.deepEqual(await stored(mark + " unclear"), [123400]);
  await context.close();

  // On a phone in German: the key adds a plus where the cursor stands and
  // leaves the field its focus.
  const phone = await open("de", { width: 390, height: 844 }, true);
  ({ form, amount, note } = await record(phone.page, mark + " phone"));
  await amount.tap();
  await amount.pressSequentially("12,50");
  const plus = form.locator(".amount-box").filter({ has: phone.page.locator("[name=amount]") }).locator(".amount-plus");
  const box = await plus.boundingBox(), field = await amount.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 38 && box.x + box.width <= field.x + field.width + 1 && Math.abs(box.y - field.y) < 2, JSON.stringify({ box, field }));
  await plus.tap();
  assert.equal(await phone.page.evaluate(() => document.activeElement?.getAttribute("name")), "amount");
  await amount.pressSequentially("7,90");
  assert.equal(await amount.inputValue(), "12,50+7,90");
  assert.equal(await compact(note), "= € 20,40");
  await checkView(phone.page, "The amount field on a phone");
  await amount.fill("2.500");
  await form.locator("[name=Label]").tap();
  assert.equal(await note.innerText(), "„2.500“ lässt sich auf zwei Arten lesen. Für ganze Euro 2500 schreiben, sonst einen Betrag mit zwei Nachkommastellen eingeben.");
  await phone.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS amount fields: sums with their result, amounts copied with thousands, a question instead of a guess, and a key for a plus on a phone");
} finally {
  await browser.close();
}
