// The paper side of the cashbook: receipt slips that carry each booking's
// journal number, the slips to print again once a later entry moves those
// numbers, and the status and cash audit reports as PDF. Every name and
// amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient();
const [y] = await unusedYears(call, 8100, 8900);
const tag = randomUUID().slice(0, 8);
const year = await call("years", { Name: "Slip exercise " + y + " " + tag, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const route = "online?event=" + ledger.ID;
const rec = (Kind, Label, Data) => ({ ID: randomUUID(), Target: randomUUID(), Base: 0, Kind, Data: { Label: Label + " " + tag, Method: "Bar", ...Data } });
const collection = rec("income", "Synthetic collection", { Date: y + "-05-10", Amount: 5250 });
const candles = rec("expense", "Synthetic candles", { Date: y + "-05-12", Amount: 800 });
await call(route, { Ops: [rec("opening", "Opening balance", { Date: y + "-01-01", Amount: 10000 }), collection, candles] });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  const base = process.env.BONFIRE_URL;
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const fetched = async (trigger) => {
    const [file] = await Promise.all([page.waitForEvent("download"), trigger()]);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  const journal = async () => {
    await page.goto(base);
    await page.locator("#fiscal-switch summary").click();
    await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
    await settled();
    await page.locator('nav [data-page="Journal"]').click();
    await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
  };
  await journal();
  // Each booking shows its number, by date. The numbers are the journal's,
  // as in the reviewer's sheet: the opening balance holds number 1.
  const number = (entry) => page.locator('[data-booking-detail="' + entry.Target + '"]').locator("xpath=ancestor::tr").locator(".journal-no").innerText();
  assert.equal(await number(collection), "No. 2");
  assert.equal(await number(candles), "No. 3");
  // All slips of the entries shown, two to a page.
  const slips = await fetched(() => page.getByRole("button", { name: "Print receipt slips for the 2 entries shown" }).click());
  assert.equal(slips.name, "Receipt slips.pdf");
  assert.equal(slips.bytes.subarray(0, 5).toString(), "%PDF-");
  await settled();
  assert.equal(await page.locator('[data-act="reprintSlips"]').count(), 0);
  // A booking entered later on an earlier day moves both numbers on.
  await call(route, { Ops: [rec("income", "Synthetic late entry", { Date: y + "-05-01", Amount: 1500 })] });
  await journal();
  assert.equal(await number(collection), "No. 3");
  const reprint = page.getByRole("button", { name: "Reprint 2 changed receipt slips" });
  await reprint.waitFor();
  await fetched(() => reprint.click());
  await settled();
  assert.equal(await page.locator('[data-act="reprintSlips"]').count(), 0);
  const printed = (await call(route, {})).slips;
  assert.deepEqual(printed[collection.Target][0], 3);
  // One slip from the booking's details.
  await page.locator('[data-booking-detail="' + candles.Target + '"]').click();
  const dialog = page.locator("dialog[open]");
  await fetched(() => dialog.getByRole("button", { name: "Print receipt slip again" }).click());
  // The print syncs and draws the details again; close them once it has.
  await settled();
  for (let tries = 0; await page.locator("dialog[open]").count() && tries < 10; tries++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));

  // The status report and the cash audit report, up to a chosen day.
  await page.locator('nav [data-page="Perioden"]').click();
  await settled();
  await page.getByRole("button", { name: "Status report", exact: true }).click();
  await dialog.getByLabel("Bookings up to").fill(y + "-05-11");
  const status = await fetched(() => dialog.getByRole("button", { name: "Download PDF" }).click());
  assert.equal(status.name, "Status report " + y + "-05-11.pdf");
  assert.equal(status.bytes.subarray(0, 5).toString(), "%PDF-");
  await page.getByRole("button", { name: "Report for the cash audit", exact: true }).click();
  await dialog.getByLabel("First cash auditor").fill("Synthetic auditor one");
  await dialog.getByLabel("Second cash auditor").fill("Synthetic auditor two");
  const audit = await fetched(() => dialog.getByRole("button", { name: "Download PDF" }).click());
  assert.equal(audit.name, "Cash audit " + y + "-12-31.pdf");
  // A day outside the fiscal year is refused.
  await page.getByRole("button", { name: "Status report", exact: true }).click();
  await dialog.getByLabel("Bookings up to").evaluate((input, day) => {
    input.removeAttribute("min");
    input.removeAttribute("max");
    input.value = day;
  }, y + 1 + "-01-05");
  await dialog.getByRole("button", { name: "Download PDF" }).click();
  await page.getByText("Choose a day of the fiscal year.").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS receipt slips with journal numbers, reprints after a moved number, status and cash audit reports");
} finally {
  await browser.close();
}
