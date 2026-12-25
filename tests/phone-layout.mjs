// The pages a cashier opens on a phone fit a 390 px screen in both schemes:
// nothing makes the page wider than the screen, no panel spills out of its
// box, and no two pieces of text are drawn over each other. A wide table may
// scroll inside its own box. The forms with several fields in a row show each
// field whole, down to 320 px. Every booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [E, L] = await unusedYears(call, 4000, 5000, 2);
const yearOf = async (starts, Name) => {
  const year = await call("years", { Name, Starts: starts, Ends: starts.slice(0, 4) + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
  return { year, ledger };
};
const earlier = await yearOf(E + "-01-01", "Phone year " + E), later = await yearOf(L + "-01-01", "Phone year " + L);
const op = (Kind, Date, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date, Label: "Synthetic " + Kind + " with a longer description", Method: "Überweisung", ...Data } });
const name = "Summer fete with a long name " + tag;
const source = await call("events", { Year: earlier.year.ID, Name: name, Starts: E + "-06-20", Ends: E + "-06-21" });
await call("online?event=" + source.ID, {
  Ops: [op("income", E + "-06-20", { Amount: 1234567, Category: "Getränke" }), op("expense", E + "-06-20", { Amount: 456789, Category: "Einkauf" })],
});
const copied = await call("manage", { Action: "copy", Target: name, Start: L + "-06-19", End: L + "-06-20", Year: later.year.ID, CopyKinds: ["wallet"] },
  200, { "X-Bonfire-Event": source.ID });
await call("online?event=" + copied, {
  Ops: [op("income", L + "-06-19", { Amount: 2345678, Category: "Getränke" }), op("expense", L + "-06-19", { Amount: 987654, Category: "Einkauf" })],
});
const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
await call("online?event=" + later.ledger.ID, {
  Ops: months.flatMap((m, i) => [
    op("income", L + "-" + m + "-05", { Amount: 100000 + i * 12345, Category: "Spenden" }),
    op("expense", L + "-" + m + "-17", { Amount: 50000 + i * 23456, Category: "Ausrüstung" }),
  ]),
});

// Two accounts whose balances are documented, for the form that takes them all.
for (const [i, account] of ["Current account with a long name", "Savings book"].entries()) {
  const id = await call("fire-accounts", { Action: "create", Name: account + " " + tag });
  await call("fire-accounts", { Action: "link", ID: id, Event: later.ledger.ID });
  await call("fire-accounts", { Action: "count", Year: later.year.ID, ID: id, Revision: 0, Opening: [12345678, 4567][i], Actual: null });
}

const pages = [
  // The event results come from their own request: their row marks the page complete.
  // The plan beside it is filled by requests of its own.
  ["overview of the cashbook", "Übersicht", later.ledger.ID, ".trend-events li, .trend-events tr && #budget:not([hidden])"],
  ["cashbook journal", "Journal", later.ledger.ID, ".entry-list.journal table"],
  // The journal before it has no figure tiles.
  ["event overview", "Übersicht", copied, "main .kpis"],
  ["statement with last year", "Perioden", copied, "#event-statement.statement-compare"],
  ["documents", "Dokumente", later.ledger.ID, "#documents"],
];

// Pieces of text whose drawn lines meet by more than a sliver. Each text is
// measured line by line, so a sentence that wraps beside a bold word is not
// taken for an overlap; text inside a box that scrolls on its own counts by
// the part of it that box shows.
function overlaps() {
  const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
  const lines = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.textContent.trim() || !el.checkVisibility?.() || el.closest(".visually-hidden, [hidden]")) continue;
    // A text cut off with an ellipsis, or scrolled out of its box, is drawn
    // only inside that box.
    let clip = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
    for (let p = el; p; p = p.parentElement)
      if (/(hidden|clip|auto|scroll)/.test(getComputedStyle(p).overflowX)) {
        const b = p.getBoundingClientRect();
        clip = { left: Math.max(clip.left, b.left), right: Math.min(clip.right, b.right), top: Math.max(clip.top, b.top), bottom: Math.min(clip.bottom, b.bottom) };
      }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      const box = { left: Math.max(r.left, clip.left), right: Math.min(r.right, clip.right), top: Math.max(r.top, clip.top), bottom: Math.min(r.bottom, clip.bottom) };
      if (box.right - box.left > 1 && box.bottom - box.top > 1) lines.push([node, box]);
    }
  }
  const found = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const [a, ra] = lines[i], [b, rb] = lines[j];
      if (a === b) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 2 && h > 2) found.push(a.textContent.trim().slice(0, 40) + " ⟷ " + b.textContent.trim().slice(0, 40));
    }
  return found.slice(0, 10);
}

// The cells of a form too narrow for what they hold, its fields that lie
// outside the screen or show their amount cut off, and missing captions.
const troubled = (scope) => scope.locator("td").evaluateAll((cells) => cells.flatMap((cell) => {
  const input = cell.querySelector("input"), found = [cell.scrollWidth > cell.clientWidth && "too narrow"];
  if (input) {
    const box = input.getBoundingClientRect();
    found.push(
      (box.left < 0 || box.right > innerWidth) && "outside the screen",
      input.scrollWidth > input.clientWidth && "cut off",
      getComputedStyle(cell, "::before").content !== JSON.stringify(cell.dataset.label) && "without a caption",
    );
  }
  return found.filter(Boolean).map((what) => (input?.getAttribute("aria-label") || cell.dataset.label || "A cell") + ": " + what);
}));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + later.year.ID + "/" + later.ledger.ID);
    await page.locator("#login [name=user]").fill("leitung");
    await page.locator("#login [name=pass]").fill(testPassword());
    await page.locator("#login button:not([type=button])").click();
    await page.locator("main h1, main h2").first().waitFor();
    for (const [label, route, event, ready] of pages) {
      const where = label + " at 390 px, " + colorScheme;
      await page.goto(origin + "/#" + encodeURIComponent(route) + "/" + later.year.ID + "/" + event);
      // No request is under way and the page's own marker is drawn. Each
      // marker belongs to its page and workspace alone, and the page before
      // it in the list never shows it, so the old page cannot pass for it.
      await page.waitForFunction((marker) => !document.querySelector('article[aria-busy="true"]') && marker.split(" && ").every((m) => document.querySelector(m)), ready);
      // Two frames: the layout of what was just drawn has settled.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + ": the page is wider than the screen.");
      const spilled = await page.evaluate(() =>
        [...document.querySelectorAll("main section, main .panel, main article")]
          .filter((el) => el.checkVisibility?.() && !/(auto|scroll)/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1)
          .map((el) => (el.querySelector("h2, h3")?.textContent || el.className).trim().slice(0, 60)));
      assert.deepEqual(spilled, [], where + ": a panel spills out of its box.");
      assert.deepEqual(await page.evaluate(overlaps), [], where + ": text drawn over other text.");
    }
    if (colorScheme === "light") {
      const dialog = page.locator("dialog[open]");
      const checked = async (scope, where) => {
        for (const width of [390, 360, 320]) {
          await page.setViewportSize({ width, height: 844 });
          assert.deepEqual(await troubled(scope), [], where + " at " + width + " px");
          assert.ok(await scope.evaluate((el) => el.scrollWidth <= el.clientWidth), where + " spills out of its box at " + width + " px");
        }
        await page.setViewportSize({ width: 390, height: 844 });
      };
      // The lines of an invoice.
      await page.goto(origin + "/#Zahlungen/" + later.year.ID + "/" + copied);
      await page.locator("main").getByRole("button", { name: "Record event transaction", exact: true }).first().click();
      const kind = dialog.locator("select[name=type]");
      if ((await kind.inputValue()) !== "sponsorship") await kind.selectOption("sponsorship");
      await dialog.locator("details.line-items > summary").click();
      const lines = dialog.locator(".line-editor");
      for (const [i, price] of ["1234,56", "12345,67"].entries()) {
        await lines.getByRole("button", { name: "Add line", exact: true }).click();
        await lines.getByLabel("Quantity, line " + (i + 1), { exact: true }).fill("2,5");
        await lines.getByLabel("Description, line " + (i + 1), { exact: true }).fill("Banner");
        await lines.getByLabel("Unit price, line " + (i + 1), { exact: true }).fill(price);
      }
      await checked(lines, "An invoice line");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      // The balances of all accounts, in a dialog as wide as the screen.
      await page.goto(origin + "/#Perioden/" + later.year.ID + "/" + later.ledger.ID);
      await page.locator("main").getByRole("button", { name: "Account reconciliation", exact: true }).click();
      await dialog.getByRole("button", { name: "Record all balances", exact: true }).click();
      const balances = dialog.locator("#fire-counts");
      await balances.waitFor();
      assert.equal(await balances.locator("input").count(), 4);
      await checked(balances, "The balances form");
      assert.equal(await dialog.evaluate((el) => el.getBoundingClientRect().width), 390);
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS key pages fit a 390 px phone in light and dark");
