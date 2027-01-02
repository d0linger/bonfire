import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

// A large cashbook draws its first 200 entries; the counts and totals cover
// all of them, and "Show more" draws the rest where reading left off.
const call = await onlineClient();
const day = (await unusedYears(call, 8905, 8995))[0] + "-05-04";
const year = await call("years", { Name: "Journal window exercise " + day.slice(0, 4), Starts: day, Ends: day });
const ledger = (await call("events")).find((e) => e.Year === year.ID && e.General);
assert.ok(ledger, "The fiscal year needs its general cashbook.");
const tag = randomUUID().slice(0, 8);
const total = 205;
const ops = Array.from({ length: total }, (_, i) => ({
  ID: randomUUID(),
  Seq: i + 1,
  Target: randomUUID(),
  Base: 0,
  ...(i
    ? { Kind: "income", Data: { Date: day, Label: "Synthetic sale " + i + " " + tag, Amount: 100, Method: "Bar", Category: "Fest" } }
    : { Kind: "opening", Data: { Date: day, Label: "Opening balance " + tag, Amount: 20000 } }),
}));
await call("online?event=" + ledger.ID, { Ops: ops });

const compact = (text) => text.replace(/\s/g, "");
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const base = process.env.BONFIRE_URL;
  const login = await context.request.post(base + "/api/login", { headers: { Authorization: admin } });
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(base);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.locator('nav [data-page="Journal"]').click();
  await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();

  const rows = page.locator(".journal tbody tr");
  const more = page.locator('[data-act="moreEntries"]');
  assert.equal(await page.locator(".journal-basis strong").innerText(), total + " entries");
  assert.equal(await rows.count(), 200);
  assert.equal(compact((await page.locator(".sums dd").allInnerTexts())[0]), "€204,00");
  await page.getByText("The table lists 200 of 205 entries; the totals include all of them.", { exact: true }).waitFor();
  assert.equal(await more.innerText(), "Show 5 more");
  // Printed, the note on rows not listed stays and its button goes.
  await page.emulateMedia({ media: "print" });
  assert.ok(await page.getByText("The table lists 200 of 205 entries; the totals include all of them.", { exact: true }).isVisible());
  assert.equal(await more.isVisible(), false);
  // The headings are words there: a key's text would be missing on each page after the first.
  assert.deepEqual(await page.locator(".journal thead .sort").evaluateAll((keys) => [...new Set(keys.map((key) => getComputedStyle(key).display + " " + getComputedStyle(key.querySelector("svg")).display))]), ["contents none"]);
  await page.emulateMedia({ media: "screen" });
  // While the table lists part of them, its totals name all entries.
  const footer = page.locator(".journal tfoot th");
  assert.equal(await footer.textContent(), "Totals of all 205 entries");

  await more.click();
  assert.equal(await rows.count(), total);
  assert.equal(await more.count(), 0);
  assert.equal(await footer.textContent(), "Totals of the 205 entries shown");
  // Focus is on the first entry added, so reading goes on where it stopped.
  assert.equal(await page.evaluate(() => document.activeElement?.closest("tr") === document.querySelectorAll(".journal tbody tr")[200]), true);

  // Another order starts again with the first window.
  await page.locator('.journal [data-column="date"]').click();
  assert.equal(await rows.count(), 200);
  // The list starts with its entries: on a small computer screen twelve of them
  // are seen at once, on a phone seven above its quick navigation.
  const seen = () =>
    page.evaluate(() => {
      scrollTo(0, 0);
      const bar = document.querySelector("#tabbar"), end = bar.getClientRects().length ? bar.getBoundingClientRect().top : innerHeight;
      return [...document.querySelectorAll(".journal tbody tr")].map((row) => row.getBoundingClientRect()).filter((at) => at.height && at.top >= 0 && at.bottom <= end).length;
    });
  for (const [width, height, least] of [[1180, 820, 12], [390, 844, 7]]) {
    await page.setViewportSize({ width, height });
    const count = await seen();
    assert.ok(count >= least, count + " entries are seen at " + width + " × " + height);
  }
  // However long the list of slips to tick, the dialog's buttons are in view with it:
  // the list scrolls by itself, on a phone the buttons stay at the end of the screen.
  for (const [width, height] of [[1180, 820], [1024, 768], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await listAction(page, "printSlips");
    await page.locator("dialog[open] .slip-count").waitFor();
    const place = await page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]"), create = dialog.querySelector("form > .actions:last-child button").getBoundingClientRect();
      return { create: create.height > 0 && create.bottom <= innerHeight && create.top >= 0, scrolls: dialog.scrollHeight > dialog.clientHeight + 1, lines: dialog.querySelectorAll(".assign-row").length };
    });
    // The opening balance has no slip.
    assert.deepEqual({ ...place, scrolls: width > 600 && place.scrolls }, { create: true, scrolls: false, lines: total - 1 }, "The slips at " + width + " × " + height);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  }
  assert.deepEqual(errors, []);
  console.log("PASS journal window: 200 of 205 entries drawn, totals of all, show more, reset on a new order, as many seen at once as promised, and the slips' buttons in view");
} finally {
  await browser.close();
}
