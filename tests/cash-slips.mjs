// The paper side of the cashbook: receipt slips that carry each booking's
// journal number, the slips to print again once a later entry moves those
// numbers, and the status and cash audit reports as PDF. Every name and
// amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient();
const [y] = await unusedYears(call, 8100, 8900);
// Without digits, which a search for a number would find.
const tag = randomUUID().slice(0, 8).replace(/\d/g, (d) => "ghijklmnop"[Number(d)]);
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
  // The slips to print are ticked in a list of the entries shown.
  const dialog = page.locator("dialog[open]");
  const choose = async () => {
    await page.getByRole("button", { name: "Print receipt slips…" }).click();
    await dialog.locator(".slip-count").waitFor();
  };
  const slip = (entry) => dialog.locator('[name="slip"][value="' + entry.Target + '"]');
  const count = () => dialog.locator(".slip-count").innerText();
  const search = dialog.getByLabel("Search by text, amount or date");
  await choose();
  assert.equal(await dialog.locator('[name="slip"]').count(), 2);
  assert.equal(await count(), "Tick the entries to print.");
  await dialog.getByRole("button", { name: "Create PDF" }).click();
  await dialog.getByText("Select the bookings to print.").waitFor();
  assert.equal(context.pages().length, 1, "no tab opens when nothing is ticked");
  // A tick stays while the search hides its entry, and the count says so.
  await slip(collection).check();
  // By the cashbook's own rules: 3 is the number, never a digit of a date.
  await search.fill("3");
  assert.equal(await slip(collection).isVisible(), false);
  assert.equal(await slip(candles).isVisible(), true);
  assert.equal(await count(), "1 receipt slip on 1 page · 1 of them hidden by the search");
  await search.press("Enter");
  assert.equal(await dialog.count(), 1, "Enter in the search prints nothing");
  // A shortcut changes only the entries the search shows.
  await dialog.getByRole("button", { name: "None", exact: true }).click();
  assert.equal(await slip(collection).isChecked(), true);
  await search.fill("52,50");
  assert.equal(await slip(collection).isVisible(), true);
  assert.equal(await slip(candles).isVisible(), false);
  await search.fill("");
  assert.equal(await count(), "1 receipt slip on 1 page");
  // The one ticked is made and noted as printed; the other is not.
  // This browser shows no PDF in a tab, so the file is saved.
  await page.evaluate(() => Object.defineProperty(navigator, "pdfViewerEnabled", { value: false, configurable: true }));
  const slips = await fetched(() => dialog.getByRole("button", { name: "Create PDF" }).click());
  assert.equal(slips.name, "Receipt slips.pdf");
  assert.equal(slips.bytes.subarray(0, 5).toString(), "%PDF-");
  await settled();
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  const noted = (await call(route, {})).slips;
  assert.deepEqual(noted[collection.Target][0], 2);
  assert.equal(noted[candles.Target], undefined);
  // The shortcut for those not printed yet takes the other one. Where the
  // browser shows PDFs, the file opens in a tab of its own.
  await choose();
  assert.match(await slip(collection).locator("xpath=..").innerText(), /Printed$/);
  await dialog.getByRole("button", { name: "Not printed yet" }).click();
  assert.equal(await slip(collection).isChecked(), false);
  assert.equal(await slip(candles).isChecked(), true);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    const { createObjectURL, revokeObjectURL } = URL;
    window.released = [];
    URL.createObjectURL = (blob) => {
      window.lastPdf = blob;
      return (window.lastAddress = createObjectURL.call(URL, blob));
    };
    URL.revokeObjectURL = (url) => {
      window.released.push(url);
      revokeObjectURL.call(URL, url);
    };
  });
  // The tab goes to the PDF: a browser with a viewer shows it there, the test
  // browser without one fetches it from there.
  const arrived = new Promise((done) => context.once("page", (opened) => {
    setTimeout(() => done("no PDF within 15 seconds"), 15000).unref();
    opened.on("download", (file) => done(file.url()));
    opened.waitForURL(/^blob:/).then(() => done(opened.url()), () => {});
  }));
  const [tab] = await Promise.all([context.waitForEvent("page"), dialog.getByRole("button", { name: "Create PDF" }).click()]);
  assert.equal(await arrived, await page.evaluate(() => window.lastAddress));
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  assert.equal(await page.evaluate(() => window.lastPdf.slice(0, 5).text()), "%PDF-");
  await settled();
  const first = await page.evaluate(() => window.lastAddress);
  assert.ok((await call(route, {})).slips[candles.Target]);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.act), "printSlips", "the focus is back on the button");
  // The next PDF leaves that of a tab still open alone.
  await choose();
  await slip(candles).check();
  const [second] = await Promise.all([context.waitForEvent("page"), dialog.getByRole("button", { name: "Create PDF" }).click()]);
  await page.waitForFunction((address) => window.lastAddress !== address, first);
  await settled();
  assert.deepEqual(await page.evaluate(() => window.released), [], "an open tab keeps its PDF");
  const last = await page.evaluate(() => window.lastAddress);
  await tab.close().catch(() => {});
  await second.close().catch(() => {});
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  // A closed tab's PDF is let go on coming back.
  await page.waitForFunction(() => window.released.length > 1);
  assert.deepEqual(await page.evaluate(() => window.released), [first, last]);
  // A tab that waits for a PDF that is refused closes again.
  await choose();
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  assert.equal(await count(), "2 receipt slips on 1 page");
  await page.route("**/api/slips", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "A booking has changed or is no slip's. Reload the cashbook." }) }));
  await dialog.getByRole("button", { name: "Create PDF" }).click();
  await dialog.getByText("Reload the cashbook.").waitFor();
  assert.equal(await count(), "2 receipt slips on 1 page");
  for (let tries = 0; context.pages().length > 1 && tries < 20; tries++) await page.waitForTimeout(100);
  assert.equal(context.pages().length, 1);
  await page.unroute("**/api/slips");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await page.locator('[data-act="reprintSlips"]').count(), 0);
  // A booking entered later on an earlier day moves both numbers on.
  await call(route, { Ops: [rec("income", "Synthetic late entry", { Date: y + "-05-01", Amount: 1500 })] });
  await journal();
  assert.equal(await number(collection), "No. 3");
  const reprint = page.getByRole("button", { name: "Reprint 2 changed receipt slips" });
  await reprint.waitFor();
  // The list marks them too.
  await choose();
  await dialog.getByRole("button", { name: "Changed since printing" }).click();
  assert.equal(await count(), "2 receipt slips on 1 page");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await fetched(() => reprint.click());
  await settled();
  assert.equal(await page.locator('[data-act="reprintSlips"]').count(), 0);
  const printed = (await call(route, {})).slips;
  assert.deepEqual(printed[collection.Target][0], 3);
  // One slip from the booking's details.
  await page.locator('[data-booking-detail="' + candles.Target + '"]').click();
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
  // No printed PDF stays open for the next person: neither when the sign-in
  // has ended meanwhile, nor after signing out.
  for (const leave of [
    async () => {
      await context.clearCookies();
      await listAction(page, "sync");
      await page.locator(".signed-out-note").waitFor();
    },
    () => page.evaluate(() => document.querySelector('[data-act="lock"]').click()),
  ]) {
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    await journal();
    await page.evaluate(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true, configurable: true }));
    await choose();
    await slip(candles).check();
    const [open] = await Promise.all([context.waitForEvent("page"), dialog.getByRole("button", { name: "Create PDF" }).click()]);
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    await settled();
    assert.equal(open.isClosed(), false);
    await Promise.all([open.waitForEvent("close"), leave()]);
  }
  assert.deepEqual(errors, []);
  console.log("PASS receipt slips ticked in a list, with journal numbers, reprints after a moved number, status and cash audit reports");
} finally {
  await browser.close();
}
