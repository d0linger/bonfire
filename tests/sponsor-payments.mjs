// How a sponsorship's money comes, chosen on the receivable: received in
// cash records the payment in the same save; a bank transfer to follow is
// listed on the overview until its receipt is confirmed, which opens the
// payment prefilled as a transfer. The invoice document of a sponsorship
// received in cash opens on its receipt. Every booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { holdCheck } from "./navigation.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 1900, 1980);
const year = await call("years", { Name: "Settlement practice " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Year: year.ID, Name: "Settlement fair " + tag, Starts: Y + "-06-01", Ends: Y + "-06-01" });
const path = "online?event=" + fair.ID;
const op = (Kind, Data, Target = randomUUID(), Base = 0) => ({ ID: randomUUID(), Kind, Target, Base, Data: { Date: Y + "-02-15", ...Data } });
const sponsor = op("contact", { Label: "Synthetic sponsor " + tag });
const patron = op("contact", { Label: "Synthetic patron " + tag });
const wallet = op("wallet", { Label: "Practice purse " + tag });
// Two transfers to follow, the earlier due first; one paid in part already.
const later = op("sponsorship", { Label: "Later banner", Amount: 20000, Contact: patron.Target, Fields: { settlement: "transfer", due: Y + "-05-01" } });
const earlier = op("sponsorship", { Label: "Earlier banner", Amount: 10000, Contact: sponsor.Target, Fields: { settlement: "transfer", due: Y + "-03-01" } });
const part = op("payment", { Label: "Part payment", Amount: 2500, Method: "Überweisung", Reference: earlier.Target, Date: Y + "-02-20" });
// Neither an open claim nor a withdrawn transfer is expected.
const open = op("sponsorship", { Label: "Open banner", Amount: 5000, Contact: sponsor.Target, Fields: {} });
const withdrawn = op("sponsorship", { Label: "Withdrawn banner", Amount: 5000, Contact: sponsor.Target, Fields: { settlement: "transfer", pledge: "Zurückgezogen" } });
await call(path, { Ops: [sponsor, patron, wallet, later, earlier, part, open, withdrawn] });
// A due date is a date, as the list sorts and shows it.
assert.match(await call(path, { Ops: [op("sponsorship", { Label: "Odd due", Amount: 100, Fields: { due: "soon" } })] }, 422), /due date/);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
async function signIn(options, where) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + where);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  return { context, page };
}
const entries = async () => (await call(path, {})).entries;

try {
  const desk = await signIn({ viewport: { width: 1360, height: 900 } }, "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  const { page } = desk;
  // The overview lists the transfers to follow, the earliest due first, with
  // what is still open; the open and the withdrawn claim are not listed.
  const panel = page.locator("section[aria-labelledby=transfers-title]");
  await panel.getByRole("heading", { name: "Expected bank transfers" }).waitFor();
  const items = panel.locator("li");
  assert.equal(await items.count(), 2);
  assert.match(await items.nth(0).innerText(), new RegExp(sponsor.Data.Label + "[\\s\\S]*Earlier banner[\\s\\S]*Overdue[\\s\\S]*75,00"));
  assert.match(await items.nth(1).innerText(), new RegExp(patron.Data.Label + "[\\s\\S]*200,00"));
  const report = await new AxeBuilder({ page }).include("section[aria-labelledby=transfers-title]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);

  // Confirming the receipt opens the payment, prefilled as a bank transfer
  // of the amount still open, on the event's payments page.
  await items.nth(0).getByRole("button", { name: /Confirm transfer received/ }).click();
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=Reference]").inputValue(), earlier.Target);
  assert.equal(await form.locator("[name=amount]").inputValue(), "75,00");
  assert.equal(await form.locator("[name=Method]").inputValue(), "Überweisung");
  await form.locator("[name=Date]").fill(Y + "-03-05");
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  const paid = (await entries()).filter((r) => r.Kind === "payment" && r.Data.Reference === earlier.Target);
  assert.deepEqual(paid.map((r) => [r.Data.Amount, r.Data.Method]).sort(), [[2500, "Überweisung"], [7500, "Überweisung"]]);
  await page.goto(origin + "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  await panel.locator("li").filter({ hasText: patron.Data.Label }).waitFor();
  assert.equal(await panel.locator("li").count(), 1);

  // A new sponsorship received in cash: one save records the claim and its
  // payment, into the purse chosen, and the pledge counts as given.
  await page.goto(origin + "/#Zahlungen/" + year.ID + "/" + fair.ID);
  await page.getByRole("button", { name: "Record event transaction" }).first().click();
  const record = page.locator("dialog[open] #record");
  await record.waitFor();
  // The dialog opens on the kind saved last, the payment above.
  const kind = page.locator("dialog[open] select[name=type]");
  if ((await kind.inputValue()) !== "sponsorship") await kind.selectOption("sponsorship");
  await record.locator("[name=field_settlement]").waitFor();
  // Invoice lines are numbered anew once one is removed, and keep what they
  // hold. A sum typed before is not said of the amount they add up to.
  const note = record.locator(".amount-note");
  await record.locator("[name=amount]").fill("60+40");
  await record.locator("[name=amount]").press("Tab");
  await note.getByText("60+40 = € 100,00").waitFor();
  await record.locator("details.line-items > summary").click();
  const lines = record.locator(".line-editor"), add = lines.getByRole("button", { name: "Add line", exact: true });
  for (const [i, price] of ["1,00", "2,00", "3,00"].entries()) {
    await add.click();
    await lines.getByLabel("Description, line " + (i + 1), { exact: true }).fill('Part "' + (i + 1) + '" ');
    await lines.getByLabel("Unit price, line " + (i + 1), { exact: true }).fill(price);
  }
  await note.waitFor({ state: "detached" });
  // Nor is one said of it that was typed after them, once a line is removed.
  await record.locator("[name=amount]").fill("1+1");
  await record.locator("[name=amount]").press("Tab");
  await note.getByText("1+1 = € 2,00").waitFor();
  await lines.getByRole("button", { name: "Remove line 1", exact: true }).click();
  assert.equal(await note.count(), 0);
  assert.deepEqual(await lines.locator("[data-line-remove]").evaluateAll((all) => all.map((b) => b.title)), ["Remove line 1", "Remove line 2"]);
  assert.ok(await lines.getByLabel("Quantity, line 1", { exact: true }).evaluate((input) => input === document.activeElement));
  assert.equal(await lines.getByLabel("Description, line 1", { exact: true }).inputValue(), 'Part "2" ');
  assert.equal(await record.locator("[name=positions]").inputValue(), '1 | Part "2" | 2,00\n1 | Part "3" | 3,00');
  assert.equal(await record.locator("[name=amount]").inputValue(), "5,00");
  for (const line of [2, 1]) await lines.getByRole("button", { name: "Remove line " + line, exact: true }).click();
  assert.equal(await record.locator("[name=positions]").inputValue(), "");
  assert.ok(await add.evaluate((button) => button === document.activeElement));
  // The description is optional and waits under More details.
  await record.locator("details.record-extra > summary").click();
  await record.locator("[name=Label]").fill("Cash banner " + tag);
  await record.locator("[name=amount]").fill("120,00");
  await record.locator("[name=Date]").fill(Y + "-06-01");
  await record.locator("[name=Contact]").selectOption(sponsor.Target);
  await record.locator("[name=field_settlement]").selectOption("cash");
  // An event without accounts takes its cash into a wallet: none is not offered.
  assert.deepEqual(await record.locator("[name=payWallet] option").evaluateAll((o) => o.map((x) => x.value)), ["", wallet.Target]);
  await record.locator("button:not([type=button]):not([data-next])").click();
  await page.locator("dialog[open]").getByText("Select the wallet that received the cash.").waitFor();
  await record.locator("[name=payWallet]").selectOption(wallet.Target);
  // The server saves the claim and its cash, but the answer is lost: the
  // form looks the save up by itself instead of sending it again, so there is
  // one claim with its one cash payment.
  let lost;
  const answered = new Promise((done) => (lost = done));
  await page.route("**/api/online?event=*", async (route) => {
    if (route.request().method() !== "POST" || !route.request().postData()?.includes('"ReceiptOnly":true')) return route.continue();
    await route.fetch();
    await route.fulfill({ status: 502, contentType: "text/plain", body: "Bad gateway" });
    lost();
  });
  const save = record.locator("button:not([type=button]):not([data-next])");
  const checked = await holdCheck(page);
  try {
    await save.click();
    await Promise.race([answered, new Promise((_, fail) => setTimeout(() => fail(Error("The save sent no request.")), 15000))]);
  } finally {
    await page.unroute("**/api/online?event=*");
  }
  assert.equal(await save.isDisabled(), true);
  checked();
  await record.waitFor({ state: "detached" });
  // Its document is offered, as after any other save.
  await page.locator("dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  const now = await entries();
  const claim = now.find((r) => r.Kind === "sponsorship" && r.Data.Label === "Cash banner " + tag);
  assert.ok(claim, "The cash sponsorship was not saved.");
  assert.equal(claim.Data.Fields.settlement, "cash");
  assert.equal(claim.Data.Fields.pledge, "Zugesagt");
  assert.equal(claim.Data.payWallet, undefined);
  const cash = now.filter((r) => r.Kind === "payment" && r.Data.Reference === claim.ID);
  assert.deepEqual(cash.map((r) => [r.Data.Amount, r.Data.Method, r.Data.Wallet, r.Data.Contact, r.Data.Date]), [[12000, "Bar", wallet.Target, sponsor.Target, Y + "-06-01"]]);

  // Its invoice document opens on the receipt; another claim opens on the transfer.
  await page.goto(origin + "/#Dokumente/" + year.ID + "/" + fair.ID);
  const documents = page.locator("#documents");
  await documents.waitFor();
  await documents.locator('[name="doc"][value="invoice"]').check();
  await documents.locator('#doc-fields [name="sponsorship"]').selectOption(claim.ID);
  await page.waitForFunction(() => document.querySelector("#documents [name=method]")?.value === "cash");
  await documents.locator('#doc-fields [name="sponsorship"]').selectOption(later.Target);
  await page.waitForFunction(() => document.querySelector("#documents [name=method]")?.value === "transfer");

  // An existing claim is not turned into cash here: its cash is a payment of its own.
  await page.goto(origin + "/#Zahlungen/" + year.ID + "/" + fair.ID);
  await page.locator("tr", { hasText: "Open banner" }).first().getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.locator("dialog[open] #record");
  await editor.waitFor();
  assert.deepEqual(await editor.locator("[name=field_settlement] option").evaluateAll((o) => o.map((x) => x.value)), ["", "transfer"]);

  // An open event deletes a receivable entered by mistake from its details,
  // with a reason; one a payment refers to offers no deletion.
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "Payments and costs" }).click();
  const details = page.locator("dialog[open]");
  await page.locator('[data-booking-detail="' + earlier.Target + '"]').first().click();
  await details.getByRole("heading", { name: "Booking details" }).waitFor();
  assert.equal(await details.locator("#booking-delete").count(), 0, "A receivable with a payment offers deletion.");
  assert.equal(await details.locator("#booking-move").count(), 0, "An event offers to move a booking.");
  await details.getByRole("button", { name: "Close" }).first().click();
  await page.locator('[data-booking-detail="' + withdrawn.Target + '"]').first().click();
  await details.locator("details.booking-manage summary").click();
  await details.locator("#booking-delete [name=reason]").fill("Test claim " + tag);
  await details.locator("#booking-delete").getByRole("button", { name: "Delete booking" }).click();
  // Deleting asks once more; Cancel keeps the booking.
  const confirm = page.locator("dialog.confirm-step");
  await confirm.getByRole("heading", { name: "Delete this booking?" }).waitFor();
  assert.ok(await confirm.locator('[data-confirm="no"]').evaluate((b) => b === document.activeElement), "Cancel does not take the focus.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await confirm.waitFor({ state: "detached" });
  assert.ok((await entries()).some((r) => r.ID === withdrawn.Target), "A cancelled deletion removed the receivable.");
  // The question goes with the editor it came from, as when the session ends.
  await details.locator("#booking-delete").getByRole("button", { name: "Delete booking" }).click();
  await confirm.waitFor();
  await page.evaluate(() => document.querySelector("#entry-dialog").close());
  await confirm.waitFor({ state: "detached" });
  assert.ok((await entries()).some((r) => r.ID === withdrawn.Target), "A withdrawn question removed the receivable.");
  await page.locator('[data-booking-detail="' + withdrawn.Target + '"]').first().click();
  await details.locator("details.booking-manage summary").click();
  await details.locator("#booking-delete [name=reason]").fill("Test claim " + tag);
  await details.locator("#booking-delete").getByRole("button", { name: "Delete booking" }).click();
  await confirm.getByRole("button", { name: "Delete booking" }).click();
  await page.locator("#discarded").getByText("Deleted: ").waitFor();
  assert.ok(!(await entries()).some((r) => r.ID === withdrawn.Target), "The withdrawn receivable is still there.");
  await desk.context.close();

  // On a phone the list and its action fit the screen.
  const phone = await signIn({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  const item = phone.page.locator("section[aria-labelledby=transfers-title] li").first();
  await item.waitFor();
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The overview is wider than the phone.");
  const box = await item.getByRole("button", { name: /Confirm transfer received/ }).boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.height >= 24, "The confirm action does not fit: " + JSON.stringify(box));
  await phone.context.close();

  assert.deepEqual(errors, []);
  console.log("PASS sponsorship settlement: cash recorded with its payment in one save, expected transfers listed due first and confirmed as a prefilled transfer, invoice document follows the claim, a mistaken receivable deleted from the event, list on a phone");
} finally {
  await browser.close();
}
