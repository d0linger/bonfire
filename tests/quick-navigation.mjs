// Phones: the main pages and Record sit in a bar at the bottom, "More" opens
// the rest of the navigation above it. Wider screens keep the sidebar.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { bookingLine } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, createUser } from "./local-api.mjs";
import { openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), day = "2861-06-14", call = await onlineClient();
const year =
  (await call("years")).find((y) => y.Starts === day) ||
  (await call("years", { Name: "Quick navigation practice", Starts: day, Ends: day }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const festival = await call("events", { Name: "Practice fair " + randomUUID().slice(0, 8), Year: year.ID, Starts: day, Ends: day });
const reader = "reader-" + randomUUID(), readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: ledger.ID });
// The Write account has a grant for the fair only; it keeps the books of the general cashbook all the same.
const writer = "writer-" + randomUUID(), writerPassword = randomUUID();
await createUser(admin, { Name: writer, Password: writerPassword, Role: "Write", Event: festival.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const tabs = (page) => page.locator("#tabbar :is(button, a)").evaluateAll((all) => all.map((b) => b.textContent.trim()));
const current = (page) =>
  page.locator('#tabbar [aria-current="page"]').evaluateAll((all) => all.map((b) => b.textContent.trim()));
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
async function signIn(page, user, password) {
  await page.goto(origin);
  await page.locator("#login [name=user]").fill(user);
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await openSidebar(page);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await page.locator("#sidebar").waitFor({ state: "hidden" });
  await settled(page);
}
async function accessible(page, scope, where) {
  const report = await new AxeBuilder({ page })
    .include(scope)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}

try {
  for (const colorScheme of ["dark", "light"]) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      colorScheme,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // Before sign-in there is nothing to navigate to.
    await page.goto(origin);
    await page.locator("#login [name=user]").waitFor();
    assert.ok(await page.locator("#tabbar").isHidden(), "The quick navigation shows before sign-in.");
    await signIn(page, "leitung", testPassword());

    // The bar holds the main pages, Record in the middle and More, and marks where the page is.
    assert.deepEqual(await tabs(page), ["Overview", "Cashbook", "Record", "Events", "More"]);
    assert.deepEqual(await current(page), ["Overview"]);
    assert.equal(await sideways(page), false, colorScheme + " overview at phone width");
    await accessible(page, "#tabbar", colorScheme + " quick navigation");
    // The bar is drawn anew with each page; focus moves on to the page.
    await page.locator("#tabbar").getByRole("link", { name: "Cashbook", exact: true }).click();
    await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
    assert.deepEqual(await current(page), ["Cashbook"]);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "content");
    // The end of the page stays above the bar.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const [lastEnd, barStart] = await page.evaluate(() => [
      Math.max(...[...document.querySelectorAll("article button")].filter((b) => b.checkVisibility()).map((b) => b.getBoundingClientRect().bottom)),
      document.querySelector("#tabbar").getBoundingClientRect().top,
    ]);
    assert.ok(lastEnd <= barStart, "The last control of the cashbook ends " + (lastEnd - barStart) + "px behind the bar.");

    // More opens the rest of the navigation above the bar, without the pages the bar holds.
    const more = page.locator("#menu-toggle");
    await more.click();
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    const nav = page.locator("nav");
    await nav.getByRole("link", { name: "Contacts", exact: true }).waitFor();
    for (const name of ["Overview", "Cashbook", "Events"])
      assert.equal(await nav.getByRole("link", { name, exact: true }).count(), 0, name + " is in the sheet as well.");
    const [sheetEnd, tabsStart] = await page.evaluate(() => [
      document.querySelector("#sidebar").getBoundingClientRect().bottom,
      document.querySelector("#tabbar").getBoundingClientRect().top,
    ]);
    assert.ok(Math.abs(sheetEnd - tabsStart) < 1, "The sheet ends " + (tabsStart - sheetEnd) + "px above the bar.");
    await accessible(page, "#sidebar", colorScheme + " navigation sheet");
    // Escape closes it and returns to More; a tap beside it closes it and does nothing else.
    await page.keyboard.press("Escape");
    await nav.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "menu-toggle");
    await more.click();
    await nav.waitFor();
    await page.mouse.click(195, 120);
    await nav.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    // A page of the sheet marks More.
    await more.click();
    await nav.getByRole("link", { name: "Contacts", exact: true }).click();
    await nav.waitFor({ state: "hidden" });
    await settled(page);
    assert.deepEqual(await current(page), []);
    assert.ok(await more.evaluate((b) => b.classList.contains("tab-elsewhere")));

    // Record offers what the general cashbook takes, names where it goes and records a booking.
    const label = "Quick entry " + randomUUID();
    await page.locator("#tabbar").getByRole("button", { name: "Record", exact: true }).click();
    let chooser = page.getByRole("dialog", { name: "Record" });
    await chooser.waitFor();
    assert.match(await chooser.locator(".booking-target").innerText(), /General cashbook/);
    const choices = () => chooser.locator(".quick-record strong").allInnerTexts();
    assert.deepEqual(await choices(), ["Expense with receipt", "Photograph receipts", "Income received", "Another transaction", "Record donation", "Record paper receipt", "Internal transfer"]);
    await accessible(page, "#entry-dialog", colorScheme + " record chooser");
    await chooser.locator(".quick-record").filter({ hasText: "Another transaction" }).click();
    const form = page.getByRole("dialog", { name: "Record transaction" });
    await form.waitFor();
    await page.locator("#record [name=Label]").fill(label);
    await page.locator("#record [name=Date]").fill(day);
    await page.locator("#record [name=amount]").fill("4,20");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await bookingLine(page, label).waitFor();
    assert.deepEqual(await current(page), ["Cashbook"]);

    // In an event Record books to the event and adds the interim count of a wallet.
    await page.locator("#tabbar").getByRole("link", { name: "Events", exact: true }).click();
    await page.locator('[data-space="' + festival.ID + '"]').click();
    await settled(page);
    assert.deepEqual(await current(page), ["Events"]);
    await page.locator("#tabbar").getByRole("button", { name: "Record", exact: true }).click();
    chooser = page.getByRole("dialog", { name: "Record" });
    await chooser.waitFor();
    assert.match(await chooser.locator(".booking-target").innerText(), new RegExp(festival.Name));
    assert.deepEqual(await choices(), [
      "Expense with receipt",
      "Photograph receipts",
      "Income received",
      "Another event transaction",
      "Record donation",
      "Record interim count",
      "Record paper receipt",
      "Internal transfer",
    ]);
    await chooser.locator(".quick-record").filter({ hasText: "Record interim count" }).click();
    await page.getByRole("dialog", { name: "Record interim count" }).waitFor();
    assert.equal(await page.locator("#record [name=Label]").inputValue(), "Interim count");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(await current(page), ["Events"]);

    // Tablets and computers keep the sidebar.
    for (const width of [800, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.locator("#tabbar").isHidden(), "The quick navigation shows at " + width + "px.");
      assert.ok(await nav.isVisible(), "The sidebar is missing at " + width + "px.");
    }
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A tap right after the page appeared arrives: looking for a shared receipt, which takes its time here, holds nothing back.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await context.request.post(origin + "/api/login", { headers: { Authorization: admin } });
    await context.addInitScript(() => {
      const wanted = sessionStorage.getItem("tap-first");
      if (wanted) {
        const open = caches.open.bind(caches), held = new Promise((done) => { globalThis.looksOn = done; });
        caches.open = async (name) => {
          if (name !== "share-pending") return open(name);
          globalThis.looks = true;
          await held;
          return open(name);
        };
      }
      addEventListener("DOMContentLoaded", () => {
        const article = document.querySelector("article");
        const drawn = new MutationObserver(() => {
          const control = article.querySelector("h1") && wanted && [...document.querySelectorAll(wanted)].find((one) => one.getClientRects().length);
          if (!control) return;
          drawn.disconnect();
          setTimeout(() => control.click(), 20);
        });
        drawn.observe(document.body, { childList: true, subtree: true });
      });
    });
    const page = await context.newPage(), overview = "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID;
    page.setDefaultTimeout(12000);
    await page.goto(origin + overview);
    await page.locator("article h1").waitFor();
    for (const [control, arrived] of [
      ["#tabbar button:not(#menu-toggle)", page.getByRole("dialog", { name: "Record" })],
      ['#tabbar a[href^="#Journal"]', page.getByRole("heading", { name: "Cashbook", exact: true })],
    ]) {
      await page.evaluate((one) => sessionStorage.setItem("tap-first", one), control);
      await page.goto("about:blank");
      await page.goto(origin + overview);
      await arrived.waitFor();
      assert.equal(await page.evaluate(() => { globalThis.looksOn(); return globalThis.looks; }), true, "Nothing was looked for: this test shows nothing.");
    }
    await context.close();
  }

  // A Write account records in the general cashbook what an administrator records there.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await signIn(page, writer, writerPassword);
    assert.deepEqual(await tabs(page), ["Overview", "Cashbook", "Record", "Events", "More"]);
    await page.locator("#tabbar").getByRole("link", { name: "Cashbook", exact: true }).click();
    await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
    await page.locator("#tabbar").getByRole("button", { name: "Record", exact: true }).click();
    const chooser = page.getByRole("dialog", { name: "Record" });
    await chooser.waitFor();
    assert.match(await chooser.locator(".booking-target").innerText(), /General cashbook/);
    assert.deepEqual(await chooser.locator(".quick-record strong").allInnerTexts(), [
      "Expense with receipt",
      "Photograph receipts",
      "Income received",
      "Another transaction",
      "Record donation",
      "Record paper receipt",
      "Internal transfer",
    ]);
    await page.keyboard.press("Escape");
    await chooser.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // An account that only reads has nothing to record: four entries, no Record.
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await signIn(page, reader, readerPassword);
  assert.deepEqual(await tabs(page), ["Overview", "Cashbook", "Events", "More"]);
  assert.equal(await sideways(page), false, "reader at 360px");
  // A session that ends while More is open leaves sign-in free to use.
  await page.locator("#menu-toggle").click();
  await page.locator("#fiscal-switch summary").click();
  await context.clearCookies();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await page.locator("#login [name=user]").click({ timeout: 5000 });
  assert.equal(await page.evaluate(() => document.body.classList.contains("menu-open")), false);
  assert.equal(await page.locator("#menu-toggle").getAttribute("aria-expanded"), "false");
  await context.close();
  console.log("PASS quick navigation on phones: main pages, a tap as soon as the page appears, Record by role and workspace (Admin, Write, Read), More sheet");
} finally {
  await browser.close();
}
