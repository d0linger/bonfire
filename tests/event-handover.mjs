// An event's counted takings go to the general cashbook in one step: a receipt
// entered there by hand is taken over, or a new cash receipt is booked. The
// event's own posting and observed balance go to zero, the event closes, and
// the cashbook shows the takings once. Every name and amount is synthetic.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { openPage } from "./navigation.mjs";

const cashier = await onlineClient();
const [y] = await unusedYears(cashier, 3100, 3900);
const day = y + "-12-19";
const year = await cashier("years", { Name: "Synthetic handover " + y, Starts: y + "-10-01", Ends: y + "-12-31" });
const ledger = (await cashier("events?year=" + year.ID)).find((e) => e.General);
const make = (Target, Kind, Data) => ({ ID: randomUUID(), Target, Kind, Data: { Label: Kind, Date: day, ...Data } });
function stand(wallet, opening, closing, ...between) {
  const count = (Phase, Amount) => make("count:" + createHash("sha256").update(wallet + "|" + Phase).digest("hex").slice(0, 32), "count",
    { Phase, Amount, Wallet: wallet, Fields: { countMode: "amount", countScope: wallet ? "wallet" : "all" } });
  return [make(wallet, "wallet", { Label: "Grey till" }), count("Anfang", opening), ...between, count("Ende", closing)];
}
// As in practice: the takings were posted in the event and typed into the cashbook as well.
const punch = await cashier("events", { Name: "Synthetic punch stand", Starts: day, Ends: day, Year: year.ID });
const till = randomUUID(), byHand = randomUUID();
await cashier("online?event=" + punch.ID, { Ops: [...stand(till, 57000, 141520),
  make("settlement:" + till, "income", { Label: "Synthetic takings", Amount: 84520, Method: "Bar", Wallet: till, Account: till, Reference: "wallet-settlement" }),
  make(randomUUID(), "actual", { Label: "Synthetic observed", Amount: 84520 })] });
await cashier("online?event=" + ledger.ID, { Ops: [make(byHand, "income", { Label: "Synthetic takings by hand", Amount: 84520, Method: "Bar" })] });
const fair = await cashier("events", { Name: "Synthetic fair", Starts: day, Ends: day, Year: year.ID });
await cashier("online?event=" + fair.ID, { Ops: stand(randomUUID(), 10000, 30000) });
const market = await cashier("events", { Name: "Synthetic market", Starts: day, Ends: day, Year: year.ID });
await cashier("online?event=" + market.ID, { Ops: stand(randomUUID(), 5000, 12000) });
// Here all tills were counted together.
const pooled = await cashier("events", { Name: "Synthetic pooled", Starts: day, Ends: day, Year: year.ID });
await cashier("online?event=" + pooled.ID, { Ops: [...["Grey till", "Blue till"].map((Label) => make(randomUUID(), "wallet", { Label })), ...stand("", 10000, 42000).slice(1)] });
// The till paid an invoice of the stand in cash, so it holds less than its takings.
const kiosk = await cashier("events", { Name: "Synthetic kiosk", Starts: day, Ends: day, Year: year.ID }), kioskTill = randomUUID();
await cashier("online?event=" + kiosk.ID, { Ops: stand(kioskTill, 10000, 25000,
  make(randomUUID(), "expense", { Label: "Synthetic sausages", Amount: 5000, Method: "Bar", Wallet: kioskTill, Account: kioskTill })) });
// Two tills that each paid something, and a till beside an invoice paid by bank transfer.
const spend = (wallet, Amount) => make(randomUUID(), "expense", { Label: "Synthetic supplies", Amount, Method: wallet ? "Bar" : "Überweisung", Wallet: wallet, Account: wallet });
const duo = await cashier("events", { Name: "Synthetic duo", Starts: day, Ends: day, Year: year.ID }), front = randomUUID(), back = randomUUID();
await cashier("online?event=" + duo.ID, { Ops: [...stand(front, 0, 9000, spend(front, 1000)), ...stand(back, 0, 5000, spend(back, 2000))] });
const uncounted = await cashier("events", { Name: "Synthetic uncounted", Starts: day, Ends: day, Year: year.ID }), countedTill = randomUUID(), openTill = randomUUID();
await cashier("online?event=" + uncounted.ID, { Ops: [...stand(countedTill, 0, 4000), ...stand(openTill, 0, 0, spend(openTill, 1000)).slice(0, -1)] });
const banked = await cashier("events", { Name: "Synthetic banked", Starts: day, Ends: day, Year: year.ID }), bankedTill = randomUUID();
await cashier("online?event=" + banked.ID, { Ops: stand(bankedTill, 0, 8000, spend("", 3000)) });

// The same with account assignment, where the event keeps a balance per account.
const accounted = await cashier("events", { Name: "Synthetic accounted", Starts: day, Ends: day, Year: year.ID, Accounts: true }), accountedTill = randomUUID(), bank = randomUUID();
await cashier("online?event=" + accounted.ID, { Ops: [make(bank, "account", { Label: "Synthetic bank" }), ...stand(accountedTill, 0, 8000,
  make(randomUUID(), "expense", { Label: "Synthetic invoice", Amount: 3000, Method: "Überweisung", Account: bank }))] });
// A till that paid out all it took, once with a receipt assigned to it by hand.
const spent = await cashier("events", { Name: "Synthetic spent", Starts: day, Ends: day, Year: year.ID }), spentTill = randomUUID();
await cashier("online?event=" + spent.ID, { Ops: stand(spentTill, 0, 0, spend(spentTill, 6000)) });
const undone = await cashier("events", { Name: "Synthetic undone", Starts: day, Ends: day, Year: year.ID }), undoneTill = randomUUID(), typedIn = randomUUID();
await cashier("online?event=" + undone.ID, { Ops: stand(undoneTill, 0, 0, spend(undoneTill, 6000)) });
await cashier("online?event=" + ledger.ID, { Ops: [make(typedIn, "income", { Label: "Synthetic assigned by hand", Amount: 2000, Method: "Bar" })] });
await cashier("events/wallet-links", { Event: undone.ID, Wallet: undoneTill, Receipt: typedIn, Request: randomUUID(), SourceRevision: 1, Revision: 0, PostRevision: 0, Amount: 2000, Counted: 6000, Reason: "" });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const base = process.env.BONFIRE_URL;
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const dialog = page.getByRole("dialog");
  const open = async (event) => {
    await openPage(page, "Events");
    await page.locator('[data-space="' + event.ID + '"]').click();
  };

  // The receipt typed in by hand is the one handed over.
  await open(punch);
  await page.getByRole("button", { name: "Hand over to the cashbook", exact: true }).first().click();
  await dialog.getByLabel("Receipt in the cashbook").selectOption("existing");
  await dialog.getByLabel("Cashbook receipt", { exact: true }).selectOption(byHand);
  await dialog.getByText(/Handed over\s+€\s*845,20/).waitFor();
  await dialog.getByText(/Set the observed balance to\s+€\s*0,00/).waitFor();
  await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  const entries = (await cashier("online?event=" + punch.ID, {})).entries;
  assert.equal(entries.find((r) => r.ID === "settlement:" + till).Data.Amount, 0);
  assert.equal(entries.find((r) => r.Kind === "actual").Data.Amount, 0);
  const links = await cashier("events/wallet-links?event=" + ledger.ID + "&receipt=" + byHand);
  assert.deepEqual(links.map((l) => [l.EventName, l.Amount]), [["Synthetic punch stand", 84520]]);
  // Once the page shows the handover, nothing is left to hand over.
  await page.getByRole("button", { name: "Hand over to the cashbook", exact: true }).first().waitFor({ state: "detached" });
  // Another address is not opened while the save still runs.
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  // The event's own overview counts the takings handed over, as the event list does.
  await page.evaluate((hash) => { location.hash = hash; }, "#Übersicht/" + year.ID + "/" + punch.ID);
  const income = page.locator(".kpi").filter({ has: page.locator("span", { hasText: /^Income$/ }) });
  await income.getByText(/In the general cashbook:\s+€\s*845,20/).waitFor();
  assert.match((await income.locator("strong").innerText()).trim(), /^€\s*845,20$/);
  assert.match((await page.locator(".kpi.result strong").innerText()).trim(), /^€\s*845,20$/);
  assert.equal((await cashier("online?event=" + punch.ID, { Action: "Abschluss" })).closed, true);
  console.log("PASS a receipt typed into the cashbook is handed over, the event's posting and observed balance go to zero and it closes");

  // Without a receipt in the cashbook the handover books one; on the closing page it also closes the event.
  const handedOver = async (label) => {
    const [receipt, ...more] = (await cashier("online?event=" + ledger.ID, {})).entries.filter((r) => r.Kind === "income" && r.Data.Label === label);
    assert.equal(more.length, 0, label + " is booked more than once");
    return receipt;
  };
  const isClosed = async (event) => (await cashier("events?year=" + year.ID)).find((e) => e.ID === event.ID).Closed;
  await open(fair);
  await page.locator('.tabs [data-page="Perioden"]').click();
  // The closing dialog names takings not yet in the cashbook.
  await page.getByRole("button", { name: "Close event", exact: true }).click();
  await dialog.getByText("The counted takings are not yet in the general cashbook", { exact: false }).waitFor();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  // Left with Escape, nothing is recorded.
  const combined = page.locator("article").getByRole("button", { name: "Hand over and close", exact: true });
  await combined.click();
  await dialog.getByLabel("Closing note (optional)").fill("Synthetic closing note");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await handedOver("Handover Synthetic fair"), undefined);
  assert.equal(await isClosed(fair), false);
  // Handed over and closed in one step, with the closing note typed in the same dialog.
  await combined.click();
  assert.equal(await dialog.getByLabel("Handover date").inputValue(), day);
  await dialog.getByText(/Handed over\s+€\s*200,00/).waitFor();
  await dialog.getByLabel("Closing note (optional)").fill("Synthetic closing note");
  await dialog.getByRole("button", { name: "Hand over and close", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await isClosed(fair), true, "The event was not closed with the handover.");
  assert.equal((await cashier("online?event=" + fair.ID, {})).closingNote, "Synthetic closing note");
  const handover = await handedOver("Handover Synthetic fair");
  assert.equal(handover?.Data.Amount, 20000);
  assert.equal(handover.Data.Method, "Bar");
  console.log("PASS without a receipt in the cashbook the closing page hands over the counted takings as one cash receipt and closes the event in one step");

  // A refused close records nothing: the dialog stays with every entry and says why.
  await open(market);
  await page.locator('.tabs [data-page="Perioden"]').click();
  await combined.click();
  await dialog.getByLabel("Closing note (optional)").fill("Synthetic kept note");
  await dialog.getByLabel(/Set the observed balance to/).uncheck();
  await dialog.getByRole("button", { name: "Hand over and close", exact: true }).click();
  await dialog.locator(".entry-error").filter({ hasText: /\S/ }).waitFor();
  assert.equal(await dialog.getByLabel("Closing note (optional)").inputValue(), "Synthetic kept note");
  assert.equal(await handedOver("Handover Synthetic market"), undefined);
  assert.equal(await isClosed(market), false);
  // Corrected in the same dialog, the step goes through.
  await dialog.getByLabel(/Set the observed balance to/).check();
  await dialog.getByRole("button", { name: "Hand over and close", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await handedOver("Handover Synthetic market"))?.Data.Amount, 7000);
  assert.equal(await isClosed(market), true);
  assert.equal((await cashier("online?event=" + market.ID, {})).closingNote, "Synthetic kept note");

  // Only the cash that is left is handed over; what the till paid stays in the event and covers its expense.
  await open(kiosk);
  await page.locator('.tabs [data-page="Perioden"]').click();
  await combined.click();
  await dialog.getByText(/Counted takings\s+€\s*200,00 · Paid from the till\s+€\s*50,00/).waitFor();
  await dialog.getByText("What the till paid stays in the event together with its expenses.", { exact: false }).waitFor();
  await dialog.getByText(/Handed over\s+€\s*150,00/).waitFor();
  await dialog.getByText(/Set the observed balance to\s+€\s*0,00/).waitFor();
  if (process.env.BONFIRE_SCREENSHOT) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOT });
  await dialog.getByRole("button", { name: "Hand over and close", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await handedOver("Handover Synthetic kiosk"))?.Data.Amount, 15000);
  assert.equal(await isClosed(kiosk), true);
  assert.equal((await cashier("online?event=" + kiosk.ID, {})).entries.find((r) => r.ID === "settlement:" + kioskTill)?.Data.Amount, 5000);
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.evaluate((hash) => { location.hash = hash; }, "#Übersicht/" + year.ID + "/" + kiosk.ID);
  await income.getByText(/In the general cashbook:\s+€\s*150,00/).waitFor();
  assert.match((await income.locator("strong").innerText()).trim(), /^€\s*200,00$/);
  assert.match((await page.locator(".kpi.result strong").innerText()).trim(), /^€\s*150,00$/);

  // While another till has yet to hand over, no balance is suggested, and its payments are no fault; the last one brings the event to zero.
  const shortfall = dialog.getByText("the event still has payments its tills do not cover", { exact: false });
  const observe = dialog.getByLabel(/Set the observed balance to/);
  await open(duo);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-handover="' + front + '"]').first().click();
  await dialog.getByText(/Handed over\s+€\s*90,00/).waitFor();
  assert.equal(await shortfall.count(), 0);
  assert.equal(await observe.count(), 0);
  await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.locator('article [data-handover="' + back + '"]').first().click();
  await dialog.getByText(/Handed over\s+€\s*50,00/).waitFor();
  assert.equal(await shortfall.count(), 0);
  await dialog.getByText(/Set the observed balance to\s+€\s*0,00/).waitFor();
  await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await cashier("online?event=" + duo.ID, { Action: "Abschluss" })).closed, true);
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  // Payments of a till still to be counted are no fault either.
  await open(uncounted);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-handover="' + countedTill + '"]').first().click();
  await dialog.getByText(/Handed over\s+€\s*40,00/).waitFor();
  assert.equal(await shortfall.count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  // A bank transfer did not come out of the till: all its cash is handed over, and the dialog names what stays uncovered.
  await open(banked);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-handover="' + bankedTill + '"]').first().click();
  await dialog.getByText(/Handed over\s+€\s*80,00/).waitFor();
  await shortfall.waitFor();
  assert.equal(await observe.count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await open(accounted);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-handover="' + accountedTill + '"]').first().click();
  await shortfall.waitFor();
  assert.equal(await observe.count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  // Tills counted together are handed over together, from the page of the wallets as from the closing.
  await open(pooled);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  const together = page.locator("article section").filter({ has: page.getByRole("heading", { name: "All wallets", exact: true }) });
  await together.getByRole("button", { name: "Hand over to the cashbook", exact: true }).click();
  await dialog.getByText(/Handed over\s+€\s*320,00/).waitFor();
  await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await handedOver("Handover Synthetic pooled"))?.Data.Amount, 32000);
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  // Nothing is left to hand over from a till that paid out all it took; its takings are posted in the event.
  await open(spent);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-settle="' + spentTill + '"]').waitFor();
  assert.equal(await page.locator('article [data-handover="' + spentTill + '"]').count(), 0);
  // The receipt assigned by hand is released in the same dialog and stays as it is.
  await open(undone);
  await page.locator('.tabs [data-page="Geldtaschen"]').click();
  await page.locator('article [data-handover="' + undoneTill + '"]').first().click();
  await dialog.getByText("Nothing is handed over any more. The receipt stays in the cashbook; delete it there with a reason.").waitFor();
  assert.equal(await dialog.locator("form").evaluate((form) => form.checkValidity()), false, "A release asks for its reason.");
  await dialog.locator('[name="reason"]').fill("Synthetic release");
  await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator('article [data-handover="' + undoneTill + '"]').waitFor({ state: "detached" });
  await page.getByText(/Linked cashbook receipts\s+€\s*0,00\s+·\s+Posted here\s+€\s*60,00/).first().waitFor();
  assert.equal((await cashier("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === typedIn)?.Data.Amount, 2000);
  assert.deepEqual(errors, []);
  console.log("PASS a till that paid for the event hands over the cash that is left, and the event closes at zero");
  console.log("PASS a refused close records no handover, keeps the dialog with its entries, and goes through once corrected");
} finally {
  await browser.close();
}
