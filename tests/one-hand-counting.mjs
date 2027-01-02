// Coins and notes counted with one hand on a phone: the keys of each line, the
// way back from the last one, the total that stays in view, and the screen
// that stays on for as long as a count is open. All names are invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { countID } from "../web/domain.js";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 9000, 9400), day = y + "-08-01";
const year = await call("years", { Name: "One hand " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const event = (Name) => call("events", { Name, Year: year.ID, Starts: day, Ends: y + "-08-02" });
const post = (to, ...rows) => call("online?event=" + to.ID, { Ops: rows.map((o) => ({ ID: randomUUID(), Target: randomUUID(), Base: 0, ...o })) });
const fete = await event("Counting fete"), change = await event("Change fete");
const tills = ["Till 1", "Till 2"], ids = tills.map(() => randomUUID());
await post(fete, ...tills.map((Label, i) => ({ Kind: "wallet", Target: ids[i], Data: { Date: day, Label } })));
await post(fete, ...(await Promise.all(ids.map(async (Wallet) => ({ Kind: "count", Target: await countID("count", Wallet, "Anfang"), Data: { Date: day, Label: "Count", Wallet, Phase: "Anfang", Amount: 1000, Fields: { countMode: "amount" } } })))));
await post(change, { Kind: "wallet", Data: { Date: day, Label: "Desk" } });

// The browser of this check has no screen: this stands in for the phone's. It
// keeps who holds the screen and lets go when the page is out of sight.
const screenStandIn = () => {
  const held = new Set();
  window.screenKept = { asked: 0, refuse: false, held: () => held.size };
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: {
      request: async () => {
        window.screenKept.asked++;
        if (window.screenKept.refuse) throw new DOMException("The battery is low.", "NotAllowedError");
        const lock = new EventTarget();
        lock.release = async () => void (held.delete(lock) && lock.dispatchEvent(new Event("release")));
        held.add(lock);
        return lock;
      },
    },
  });
  window.lookAway = (away) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: away ? "hidden" : "visible" });
    if (away) for (const lock of held) lock.release();
    document.dispatchEvent(new Event("visibilitychange"));
  };
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
async function open(width, height, at, route) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
  await context.addInitScript(screenStandIn);
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#" + encodeURIComponent(route) + "/" + year.ID + "/" + at.ID);
  const dialog = page.locator("dialog[open]");
  const key = (coin, step) => dialog.locator(`[data-denomination="${coin}"][data-step="${step}"]`);
  const text = async (selector) => (await dialog.locator(selector).innerText()).replace(/[\s\u00a0]+/g, " ").trim();
  return {
    context, page, dialog, key, text,
    count: (coin) => dialog.locator(`[name="coin${coin}"]`),
    undo: dialog.locator("[data-undo-tap]"),
    total: () => text("#count-total"),
    last: () => text("[data-last-tap]"),
    kept: () => page.evaluate(() => [window.screenKept.asked, window.screenKept.held()]),
    says: (on) => dialog.locator("[data-awake]").waitFor({ state: on ? "visible" : "hidden" }),
  };
}
async function check(page, where) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the screen.");
  const report = await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}

async function counting() {
  const { context, page, dialog, key, count, undo, total, last, kept, says, text } = await open(390, 844, fete, "Geldtaschen");
  const form = dialog.locator("#record"), mode = form.locator("[name=field_countMode]");
  await page.locator(".wallet-line").getByRole("button", { name: "Count closing balance · Till 1", exact: true }).click();
  // An amount typed in needs no screen that stays on.
  assert.deepEqual(await kept(), [0, 0]);
  await mode.selectOption("pieces");
  await says(true);
  assert.deepEqual(await kept(), [1, 1]);

  // Seven lines fit above the total, with keys wide and high enough for a thumb.
  await form.locator('.piece-row:has([name="coin100"])').evaluate((row) => row.scrollIntoView({ block: "center" }));
  const seen = await page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect(), top = box(document.querySelector("#record > .form-body")).top, bar = box(document.querySelector(".count-bar"));
    const keys = [...document.querySelectorAll(".piece-row button")].map(box);
    return {
      lines: [...document.querySelectorAll(".piece-row")].map(box).filter((r) => r.top >= top - 1 && r.bottom <= bar.top + 1).length,
      wide: Math.min(...keys.map((k) => k.width)), high: Math.min(...keys.map((k) => k.height)),
      free: bar.bottom <= box(document.querySelector("#record > .actions")).top + 1,
    };
  });
  assert.ok(seen.lines >= 7 && seen.wide >= 44 && seen.high >= 44 && seen.free, JSON.stringify(seen));
  await check(page, "The count of coins and notes");

  // Notes go up by one, five and ten, coins by a roll of the bank.
  for (const [step, sum] of [[1, "€ 20,00"], [1, "€ 40,00"], [5, "€ 140,00"], [10, "€ 340,00"], [-1, "€ 320,00"]]) {
    await key(2000, step).tap();
    assert.equal(await total(), sum);
  }
  assert.deepEqual([await count(2000).inputValue(), await text('[data-piece="2000"]'), await last()], ["16", "€ 320,00", "€ 20,00 · −1"]);
  // Nothing is less than none: the key does nothing and is not the last one.
  await key(1000, -1).tap();
  assert.deepEqual([await count(1000).inputValue(), await last()], ["0", "€ 20,00 · −1"]);
  await count(2000).fill("0");
  const rolls = [[200, 25, "€ 50,00"], [100, 25, "€ 75,00"], [50, 40, "€ 95,00"], [20, 40, "€ 103,00"], [10, 40, "€ 107,00"], [5, 50, "€ 109,50"], [2, 50, "€ 110,50"], [1, 50, "€ 111,00"]];
  for (const [coin, roll, sum] of rolls) {
    await key(coin, roll).tap();
    assert.equal(await total(), sum);
  }
  assert.equal(await last(), "€ 0,01 · Roll +50");
  assert.equal(await form.getByRole("button", { name: "Roll +25 at € 2,00", exact: true }).count(), 1);

  // Each step is undone in turn, and with none left the key does nothing.
  for (const [, , sum] of rolls.slice(0, -1).reverse()) {
    await undo.tap();
    assert.equal(await total(), sum);
  }
  assert.equal(await undo.getAttribute("aria-disabled"), "false");
  await undo.tap();
  assert.deepEqual([await total(), await last(), await undo.getAttribute("aria-disabled")], ["€ 0,00", "–", "true"]);
  await undo.tap({ force: true });
  assert.equal(await total(), "€ 0,00");
  // A number typed since is not taken back along with a key.
  await key(500, 5).tap();
  await count(100).fill("7");
  assert.deepEqual([await last(), await undo.getAttribute("aria-disabled"), await total()], ["–", "true", "€ 32,00"]);

  // With a keyboard, Enter goes from count to count, each in view above the bar.
  await count(20000).focus();
  for (const coin of [10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1]) {
    await page.keyboard.press("Enter");
    const at = await page.evaluate(() => {
      const field = document.activeElement.getBoundingClientRect(), bar = document.querySelector(".count-bar").getBoundingClientRect();
      return [document.activeElement.name, field.bottom <= bar.top];
    });
    assert.deepEqual(at, ["coin" + coin, true]);
  }

  // Out of sight the browser lets go of the screen; back again it is asked anew.
  await page.evaluate(() => window.lookAway(true));
  await says(false);
  assert.deepEqual(await kept(), [1, 0]);
  await page.evaluate(() => window.lookAway(false));
  await says(true);
  assert.deepEqual(await kept(), [2, 1]);

  // The screen stays on for the next wallet's count too, also once the form
  // before has told that it closed.
  await form.getByRole("button", { name: "Save and next wallet", exact: true }).tap();
  await page.waitForFunction(() => document.querySelector("dialog[open] #entry-title")?.textContent.includes("Till 2"));
  await says(true);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  const [asked, held] = await kept();
  assert.deepEqual([held, await dialog.locator("[data-awake]").isVisible(), await total(), await last()], [1, true, "€ 0,00", "–"]);
  const [first] = (await call("online?event=" + fete.ID, {})).entries.filter((r) => r.Kind === "count" && r.Data.Phase === "Ende").map((r) => r.Data);
  assert.deepEqual([first.Amount, first.Pieces[500], first.Pieces[100]], [3200, 5, 7]);
  // Entering the amount ends it, counting again starts it, and so does closing.
  await mode.selectOption("amount");
  assert.deepEqual(await kept(), [asked, 0]);
  await mode.selectOption("pieces");
  await says(true);
  assert.deepEqual(await kept(), [asked + 1, 1]);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => !window.screenKept.held());

  // A phone that does not allow it says nothing, and counts all the same.
  await page.evaluate(() => (window.screenKept.refuse = true));
  await page.locator(".wallet-line").getByRole("button", { name: "Count closing balance · Till 2", exact: true }).click();
  await mode.selectOption("pieces");
  await key(1000, 1).tap();
  assert.deepEqual([await total(), await dialog.locator("[data-awake]").isVisible()], ["€ 10,00", false]);

  // With the last wallet saved nothing is counted any more, though a window
  // with the takings of all follows.
  await page.evaluate(() => (window.screenKept.refuse = false));
  await mode.selectOption("amount");
  await mode.selectOption("pieces");
  await says(true);
  await form.getByRole("button", { name: "Save", exact: true }).tap();
  await dialog.getByRole("heading", { name: "All wallets are counted", exact: true }).waitFor();
  await page.waitForFunction(() => !window.screenKept.held());
  await context.close();
}

// One amount for several wallets: on a phone the total stays above the save row.
async function bulk() {
  const { context, page, dialog, key, total, says, kept } = await open(375, 667, change, "Geldtaschen");
  await page.getByRole("button", { name: "Bulk wallet entry", exact: true }).click();
  await dialog.locator("[name=AmountMode]").selectOption("pieces");
  await says(true);
  await key(200, 25).tap();
  await dialog.locator('.piece-row:has([name="coin500"])').evaluate((row) => row.scrollIntoView({ block: "center" }));
  assert.deepEqual([await total(), await dialog.locator("#bulk-per-wallet").innerText().then((t) => t.replace(/\u00a0/g, " "))], ["€ 50,00", "€ 50,00"]);
  const [bar, row] = await page.evaluate(() => [document.querySelector(".count-bar"), document.querySelector("dialog[open] form > .actions")].map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.bottom]));
  assert.ok(bar[1] <= row[0] + 1 && row[1] <= 668, "The total " + bar + " lies behind the save row " + row);
  await check(page, "The entry for several wallets");
  // The answer to a batch gets lost, and it turns out to be saved with other
  // counts: there is nothing to count any more, though the dialog stays open.
  let sent;
  await page.route("**/api/events/wallet-batch", (route) => {
    sent = route.request().postDataJSON();
    return route.abort("failed");
  }, { times: 1 });
  await dialog.locator('[name="wallet"]').first().check();
  await dialog.getByRole("button", { name: "Save wallet entries", exact: true }).click();
  const again = dialog.getByRole("button", { name: "Retry wallet entries", exact: true });
  await again.waitFor();
  assert.deepEqual(await kept(), [1, 1]);
  await call("events/wallet-batch", { ...sent, Pieces: { 500: 3 } });
  await again.click();
  await dialog.getByRole("button", { name: "Acknowledge saved batch", exact: true }).waitFor();
  await page.waitForFunction(() => !window.screenKept.held());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await kept(), [1, 0]);
  await context.close();
}

// A collection counted at the table: its amount follows the keys, on a screen
// of 320 pixels too.
async function booking() {
  const { context, page, dialog, key, undo, last, total, kept } = await open(320, 640, ledger, "Journal");
  await recordBooking(page);
  const amount = dialog.locator("[name=amount]");
  await dialog.locator("[name=withPieces]").check();
  await key(200, 25).tap();
  await key(1000, 1).tap();
  assert.equal(await amount.inputValue(), "60,00");
  await undo.tap();
  assert.deepEqual([await amount.inputValue(), await last()], ["50,00", "€ 2,00 · Roll +25"]);
  // With half a coin there is no amount, not the one from before.
  for (const [count, stands, sum] of [["1.5", "Check quantities", ""], ["3", "€ 6,00", "6,00"]]) {
    await dialog.locator("[name=coin200]").fill(count);
    assert.deepEqual([await total(), await amount.inputValue()], [stands, sum]);
  }
  assert.ok(await dialog.locator("#record > .form-body").evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "The lines are wider than the form.");
  await check(page, "A booking counted in coins and notes");
  // Another type without coins in the same window lets the screen go dark again.
  assert.deepEqual(await kept(), [1, 1]);
  await dialog.locator("[name=type]").selectOption("bill");
  await page.waitForFunction(() => !window.screenKept.held());
  await context.close();
}

// The change at hand and the plan per wallet show the coins from the start, so
// they keep the screen on too, also once taken up again after a reload.
async function changeMoney() {
  const { context, page, dialog, key, total, says, kept } = await open(390, 844, change, "Geldtaschen");
  const form = (action) => page.locator('[data-wallet-action="' + action + '"]').click();
  await page.getByText("More actions", { exact: true }).click();
  for (const action of ["reserve", "plan"]) {
    await form(action);
    await says(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction(() => !window.screenKept.held());
  }
  await form("reserve");
  await key(1000, 1).tap();
  await page.reload();
  await page.getByRole("button", { name: "Resume entry", exact: true }).click();
  await says(true);
  assert.deepEqual([await total(), await kept()], ["€ 10,00", [1, 1]]);
  await context.close();
}

try {
  await Promise.all([counting(), bulk(), booking(), changeMoney()]);
  assert.deepEqual(errors, []);
  console.log("PASS: coins and notes are counted with one hand, each key can be undone, and the screen stays on");
} finally {
  await browser.close();
}
