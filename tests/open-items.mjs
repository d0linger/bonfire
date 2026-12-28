// The lists of open items in the entry forms: a repayment is offered only
// with the personal advances not yet repaid in full and what is open of each,
// fills in that amount and says which advance it would overpay. Correcting
// one, its own share is open again. A paid receivable takes no further
// payment, but a document still belongs to it. Every booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 2300, 2380);
const year = await call("years", { Name: "Open items " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Year: year.ID, Name: "Open items fair " + tag, Starts: Y + "-06-01", Ends: Y + "-06-02" });
const path = "online?event=" + fair.ID;
const op = (Kind, Label, Amount, Data = {}) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: Y + "-06-01", Label: Label + " " + tag, Amount, ...Data } });
const repaid = op("outlay", "Cable", 2000), partly = op("outlay", "Decoration", 5000), open = op("outlay", "Cooler", 12000);
const paid = op("sponsorship", "Paid banner", 3000), due = op("sponsorship", "Open banner", 4000);
await call(path, {
  Ops: [
    repaid, partly, open, paid, due,
    op("reimbursement", "Cable repaid", 2000, { Method: "Bar", Reference: repaid.Target }),
    op("reimbursement", "Part of the decoration", 2000, { Method: "Bar", Reference: partly.Target }),
    op("payment", "Banner paid", 3000, { Method: "Überweisung", Reference: paid.Target }),
  ],
});
const repayments = async (label) => (await call(path, {})).entries.filter((r) => r.Kind === "reimbursement" && r.Data.Label === label + " " + tag);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const dialog = page.locator("dialog[open]"), form = dialog.locator("#record");
  const amount = form.locator("[name=amount]"), reference = form.locator("[name=Reference]"), alert = page.locator("#entry-error");
  const save = () => dialog.locator("#record button:not([type=button]):not([data-next])").click();
  const offered = async () => (await reference.locator("option").allInnerTexts()).filter((text) => text !== "—").map((text) => text.replace(/\s/g, " ").replaceAll(" " + tag, "")).sort();
  const record = async (kind) => {
    await page.locator("main").getByRole("button", { name: "Record event transaction", exact: true }).first().click();
    await form.waitFor();
    const type = dialog.locator("select[name=type]");
    if ((await type.inputValue()) !== kind) await type.selectOption(kind);
    await form.waitFor();
  };
  const describe = async (label) => {
    await form.locator("[name=Label]").fill(label + " " + tag);
    await form.locator("[name=Date]").fill(Y + "-06-02");
  };
  await page.goto(origin + "/#Zahlungen/" + year.ID + "/" + fair.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.getByRole("heading", { name: "Payments and costs", exact: true }).waitFor();

  // One advance is repaid in full and is not offered again.
  await record("reimbursement");
  assert.deepEqual(await offered(), ["Cooler · open € 120,00", "Decoration · open € 30,00"]);
  await describe("Cooler repaid");
  await reference.selectOption(partly.Target);
  assert.equal(await amount.inputValue(), "30,00");
  await reference.selectOption(open.Target);
  assert.equal(await amount.inputValue(), "120,00");
  // Cleared by hand, it stays empty whichever advance is chosen next.
  await amount.fill("");
  await reference.selectOption(partly.Target);
  assert.equal(await amount.inputValue(), "");
  await reference.selectOption(open.Target);
  assert.equal(await amount.inputValue(), "");
  // More than is open is refused at the amount, and names the advance.
  await amount.fill("120,01");
  await save();
  await alert.getByText("The repayment is larger than what is still open of the advance: Cooler " + tag + " · open € 120,00", { exact: true }).waitFor();
  assert.equal(await amount.getAttribute("aria-invalid"), "true");
  await amount.fill("50,00");
  await save();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await repayments("Cooler repaid")).map((r) => [r.Data.Reference, r.Data.Amount]), [[open.Target, 5000]]);

  // Several at once: each share has its own limit.
  await record("reimbursement");
  assert.deepEqual(await offered(), ["Cooler · open € 70,00", "Decoration · open € 30,00"]);
  await describe("Both repaid");
  await form.getByText("Allocate grouped reimbursement", { exact: true }).click();
  const share = (advance) => form.locator('[name="alloc_' + advance.Target + '"]');
  assert.equal(await share(repaid).count(), 0);
  await form.getByText("Decoration " + tag + " · maximum € 30,00", { exact: false }).waitFor();
  await share(partly).fill("40,00");
  await share(open).fill("60,00");
  await amount.fill("100,00");
  await save();
  await alert.getByText("The repayment is larger than what is still open of the advance: Decoration " + tag + " · open € 30,00", { exact: true }).waitFor();
  assert.equal(await share(partly).getAttribute("aria-invalid"), "true");
  await share(partly).fill("30,00");
  await share(open).fill("70,00");
  await save();
  await dialog.waitFor({ state: "detached" });
  const [both] = await repayments("Both repaid");
  assert.deepEqual(both.Data.Allocations, { [partly.Target]: 3000, [open.Target]: 7000 });

  // Nothing is left to repay, and the form says so.
  await record("reimbursement");
  assert.deepEqual(await offered(), []);
  await form.getByText("Every personal advance recorded here has been repaid.", { exact: true }).waitFor();
  assert.equal(await form.locator('[name^="alloc_"]').count(), 0);
  // A receivable paid in full takes no payment.
  await dialog.locator("select[name=type]").selectOption("payment");
  await form.locator("[name=Reference]").waitFor();
  assert.deepEqual((await offered()).map((text) => text.split(" · ")[0]), ["Open banner"]);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "detached" });

  // Correcting the repayment, its own shares are open again; the advances
  // others repaid in full stay out.
  await page.locator('[data-edit="' + both.ID + '"]').first().click();
  await form.waitFor();
  assert.deepEqual(await offered(), ["Cooler · open € 70,00", "Decoration · open € 30,00"]);
  assert.equal(await share(partly).inputValue(), "30,00");
  await share(partly).fill("10,00");
  await amount.fill("80,00");
  await form.locator("[name=Note]").fill("Part of it was a gift");
  await save();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await repayments("Both repaid")).map((r) => r.Data.Allocations), [{ [partly.Target]: 1000, [open.Target]: 7000 }]);

  // A document is attached to the paid receivable from its details.
  await page.locator('[data-booking-detail="' + paid.Target + '"]').first().click();
  await page.locator("#entry-dialog [data-attach-to]").click();
  await form.waitFor();
  assert.equal(await form.locator("[name=Reference]:checked").inputValue(), paid.Target);
  await form.locator('[name="file"]').setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n") });
  await save();
  await dialog.locator("#record").waitFor({ state: "detached" });
  assert.deepEqual((await call(path, {})).entries.filter((r) => r.Kind === "attachment").map((r) => r.Data.Reference), [paid.Target]);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS repayments offer open advances only and name the one they would overpay; a paid receivable still takes documents");
