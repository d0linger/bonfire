// An event on a phone: the bar in one line, four figures that add up, a line per wallet with its next step, and the
// way from one count to the next and into the cashbook. A computer keeps its tables. All names are invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { countID } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { openSidebar } from "./navigation.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 3700, 3890), day = Y + "-05-01";
const year = await call("years", { Name: "Phone year " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const event = (Name, Ends = day) => call("events", { Name, Year: year.ID, Starts: day, Ends });
const post = (to, ...Ops) => call("online?event=" + to.ID, { Ops: Ops.map((o) => ({ ID: randomUUID(), Target: randomUUID(), Base: 0, ...o })) });
const row = (Kind, Label, Data, Target = randomUUID()) => ({ Kind, Target, Data: { Date: day, Label, ...Data } });
const count = async (Wallet, Phase, Amount) =>
  row("count", "Count", { Wallet, Phase, Amount, Fields: { countMode: "amount", countScope: Wallet ? "wallet" : "all" } }, await countID("count", Wallet, Phase));

const fete = await event("Spring fete " + tag), [bar, entry, grill, north] = Array.from({ length: 4 }, () => randomUUID());
await post(fete, row("bar", "North gate", {}, north), row("wallet", "Bar till", {}, bar), row("wallet", "Grill till", {}, grill), row("wallet", "Entry till", { Bar: north }, entry));
await post(fete, await count(bar, "Anfang", 30000), await count(grill, "Anfang", 20000), await count(entry, "Anfang", 10000));
await post(fete, row("income", "Stand fee", { Amount: 48000, Method: "Überweisung" }), row("expense", "Drinks", { Amount: 150000, Method: "Überweisung" }));
// Nothing counted yet, over two days; without any wallet; and one counted as a whole.
const fresh = await event("Fresh fete " + tag, Y + "-05-02"), plain = await event("Plain day " + tag), whole = await event("Pooled fete " + tag);
await post(fresh, row("wallet", "First till", {}), row("wallet", "Second till", {}));
await post(plain, row("income", "Donation box", { Amount: 31250, Method: "Bar" }), row("expense", "Snacks", { Amount: 11820, Method: "Bar" }));
await post(whole, row("wallet", "Left till", {}), row("wallet", "Right till", {}), await count("", "Anfang", 40000));
// One wallet, counted and ready to be handed over.
const single = await event("Single fete " + tag), only = randomUUID();
await post(single, row("wallet", "Only till", {}, only), await count(only, "Anfang", 10000), await count(only, "Ende", 60000));
const reader = "phone-reader-" + tag, readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: fresh.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
async function open(route, at, { width = 390, who = admin, ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "Europe/Vienna", ...more });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: who } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#" + encodeURIComponent(route) + "/" + year.ID + "/" + at.ID);
  await page.locator("article h1").waitFor();
  return { context, page, dialog: page.locator("dialog[open]") };
}
const plainText = async (locator) => (await locator.innerText()).replace(/\s+/g, " ").trim();
const texts = async (locator) => (await locator.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
const figures = (page) => texts(page.locator(".kpis .kpi"));
const lines = (page) => texts(page.locator(".wallet-line:not(details), .wallet-line > summary"));
const tab = (page, name) => page.locator(".tabs").getByRole("link", { name, exact: true });
// Nothing wider than the screen, every button high enough for a thumb, and no barrier for a screen reader.
async function check(page, where) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), where + " is wider than the screen.");
  const low = await page.locator("article button, article summary, article .tabs a").evaluateAll((all) =>
    all.filter((b) => b.checkVisibility()).map((b) => [b.textContent.trim(), b.getBoundingClientRect().height]).filter(([, high]) => high < 43.5));
  assert.deepEqual(low, [], where);
  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}

try {
  const { context, page, dialog } = await open("Veranstaltungen", fete);
  // The bar is one line with the page's name and the search. Language and colours are in the menu "More".
  const bars = page.locator(".topbar");
  assert.ok((await bars.boundingBox()).height <= 60);
  assert.equal(await plainText(bars.locator("#crumb")), "Events");
  await bars.getByRole("button", { name: "Search everywhere", exact: true }).click();
  await page.getByRole("dialog", { name: "Search everywhere" }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  const language = page.locator("#language-mode"), look = page.locator("#look");
  assert.equal(await language.isVisible(), false);

  // The heading says the day as one speaks of it, also once the language is changed in the menu, which stays open.
  const head = page.locator(".page-head");
  assert.equal(await page.locator("h1").innerText(), fete.Name);
  const weekday = (language) => new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(new Date(day));
  const said = async (pattern) => head.locator("p").getByText(pattern).waitFor();
  await said(new RegExp("^" + weekday("en-GB") + ",? 1 May " + Y + "$"));
  await openSidebar(page);
  assert.ok(await look.getByRole("button", { name: /^Colour scheme: / }).isVisible());
  assert.equal(await page.locator("nav").getByRole("button", { name: "Search everywhere" }).isVisible(), false);
  await language.click();
  await said(weekday("de-AT") + ", 1. Mai " + Y);
  assert.ok(await language.isVisible(), "The menu closed with the change of language.");
  await language.click();
  await said(new RegExp("^" + weekday("en-GB")));
  await page.locator("#menu-toggle").click();

  // The tabs are one row, which opens at the page's own.
  const tabs = page.locator(".tabs"), held = (name) => tab(page, name).evaluate((a) => {
    const box = a.getBoundingClientRect(), seen = a.closest(".tabs").getBoundingClientRect();
    return box.left >= seen.left - 1 && box.right <= seen.right + 1;
  });
  assert.ok((await tabs.boundingBox()).height < 60 && (await tabs.evaluate((e) => e.scrollWidth > e.clientWidth)));
  await tab(page, "Closing").click();
  await page.getByRole("heading", { name: "Closing", exact: true, level: 1 }).waitFor();
  await page.waitForFunction(() => document.querySelector(".tabs").scrollLeft > 0);
  assert.ok(await held("Closing"));
  assert.deepEqual(await lines(page), ["Bar till Change money € 300,00 Count", "Grill till Change money € 200,00 Count", "Entry till Change money € 100,00 Count"]);
  await tab(page, "Overview").click();
  await page.locator(".kpis").waitFor();

  // Before a wallet is counted the figures are those of the bookings.
  assert.deepEqual(await figures(page), ["Income € 480,00", "Expenses € 1.500,00", "Result so far −€ 1.020,00"]);
  assert.ok(await page.locator(".kpi.featured.negative").isVisible());
  assert.deepEqual(await texts(page.locator(".wallet-bar")), ["Bar · North gate"]);
  await check(page, "The overview of an event");

  // A count started there goes on with the wallets' page: the next wallet follows each save.
  await page.getByRole("button", { name: "Count closing balance · Bar till", exact: true }).click();
  const amount = dialog.locator("[name=amount]");
  const titled = (text) => page.waitForFunction((t) => document.querySelector("dialog[open] #entry-title")?.textContent === t, text);
  await titled("Count closing balance · Bar till · 1 of 3 wallets");
  assert.equal(await page.locator("h1").innerText(), "Wallets");
  await amount.fill("1500");
  await dialog.getByRole("button", { name: "Save and next wallet", exact: true }).click();
  await titled("Count closing balance · Grill till · 2 of 3 wallets");
  await amount.fill("950");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const card = page.locator(".wallet-card"), heading = card.locator(".count-head");
  assert.equal(await plainText(heading), "2 of 3 counted Cash so far € 1.950,00 Continue counting");
  assert.deepEqual(await lines(page), ["Bar till counted € 1.500,00 · Unconfirmed + € 1.200,00", "Grill till counted € 950,00 · Unconfirmed + € 750,00", "Entry till Change money € 100,00 Count"]);

  // The overview counts the takings found so far, and says which wallet is left.
  await tab(page, "Overview").click();
  assert.deepEqual(await figures(page), ["Cash takings counted € 1.950,00", "Other income € 480,00", "Expenses € 1.500,00", "Result so far € 930,00"]);
  await page.locator(".task").getByText("Count 1 wallet at the end", { exact: true }).click();
  await heading.getByRole("button", { name: /^Continue counting/ }).click();
  await titled("Count closing balance · Entry till · 3 of 3 wallets");
  await amount.fill("600");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.getByRole("heading", { name: "All wallets are counted", exact: true }).waitFor();
  await dialog.locator(".actions").getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await plainText(heading), "All wallets are counted Cash takings: € 2.450,00 Hand over to the cashbook");

  // A counted wallet unfolds to its settlement and stays so while the page is drawn anew.
  const grilled = page.locator("#wallet-" + grill);
  await grilled.locator("summary").first().click();
  await grilled.getByText(/Returned since count\s+€\s*0,00 · Still held\s+€\s*950,00/).waitFor();
  await grilled.getByText(/Counted takings\s+€\s*750,00/).waitFor();
  await grilled.getByRole("button", { name: "Correct the closing count", exact: true }).click();
  await dialog.locator("[name=amount]").fill("960");
  await dialog.locator("[name=Note]").fill("A note was stuck in the drawer.");
  await dialog.getByRole("button", { name: "Save correction", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await grilled.getByText(/Counted takings\s+€\s*760,00/).waitFor();
  await check(page, "The wallets with one unfolded");
  // What others entered meanwhile comes with one tap at the top.
  await post(fete, row("expense", "Ice", { Amount: 2000, Method: "Überweisung" }));
  await page.locator(".page-head").getByRole("button", { name: "Refresh entries", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  assert.ok(await grilled.evaluate((d) => d.open));

  // Handed over, one wallet after the other, the takings count once as before.
  await tab(page, "Overview").click();
  const shown = ["Cash takings counted € 2.460,00", "Other income € 480,00", "Expenses € 1.520,00", "Result so far € 1.420,00"];
  assert.deepEqual(await figures(page), shown);
  assert.match((await texts(page.locator(".task"))).join("; "), /^Hand over to the cashbook € 2\.460,00; /);
  for (const done of [1, 2, 3]) {
    await page.locator(".page-end").getByRole("button", { name: "Hand over to the cashbook", exact: true }).click();
    await dialog.getByRole("button", { name: "Hand over", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await page.waitForFunction((n) => [...document.querySelectorAll(".wallet-line small")].filter((e) => e.textContent.endsWith("handed over")).length === n, done);
    assert.deepEqual(await figures(page), shown);
  }
  assert.equal(await page.getByRole("button", { name: /^Hand over to the cashbook/ }).count(), 0);
  const handed = (await call("online?event=" + ledger.ID, {})).entries.filter((r) => r.Kind === "income").map((r) => r.Data.Amount).sort((a, b) => a - b);
  assert.deepEqual(handed, [50000, 76000, 120000]);
  // Turned into a computer's window, the page has its tables, and back again the lines.
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.locator(".wallet-table").waitFor();
  assert.equal(await page.locator(".wallet-lines").count(), 0);
  assert.ok(await language.isVisible() && !(await page.locator("#bar-search").isVisible()));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".wallet-lines").waitFor();
  assert.equal(await page.locator(".wallet-table").count(), 0);
  // What is being chosen for a report on the closing page stays until it is taken back.
  await tab(page, "Closing").click();
  const report = page.locator("#globalPeriod"), from = report.locator("[name=start]"), scope = report.locator("[name=scope]"), first = [await from.inputValue(), await scope.inputValue()];
  const chosen = [first[0].replace(/\d\d$/, "28"), "journal-period"];
  assert.notDeepEqual(chosen, first);
  for (const [values, width, home] of [[chosen, 1180, ".topbar"], [first, 390, "#look"]]) {
    await from.fill(values[0]);
    await scope.selectOption(values[1]);
    await report.evaluate((form) => (form.dataset.before = "1"));
    await page.setViewportSize({ width, height: 844 });
    await page.locator(home + " #language-mode").waitFor({ state: "attached" });
    assert.deepEqual([await from.inputValue(), await scope.inputValue(), await report.getAttribute("data-before")], [...values, values === chosen ? "1" : null]);
  }
  await context.close();

  // Handed over and closed in one step, what was found so far is the event's result.
  const last = await open("Veranstaltungen", single, { colorScheme: "dark" });
  assert.deepEqual(await figures(last.page), ["Cash takings counted € 500,00", "Other income € 0,00", "Expenses € 0,00", "Result so far € 500,00"]);
  await last.page.locator(".page-end").getByRole("button", { name: "Hand over and close", exact: true }).click();
  await last.dialog.getByRole("button", { name: "Hand over and close", exact: true }).click();
  await last.page.getByText("Event result", { exact: true }).waitFor();
  assert.deepEqual(await figures(last.page), ["Cash takings counted € 500,00", "Other income € 0,00", "Expenses € 0,00", "Event result € 500,00"]);
  assert.deepEqual(await lines(last.page), ["Only till counted € 600,00 · handed over + € 500,00"]);
  await check(last.page, "A closed event in the dark");
  await tab(last.page, "Wallets").click();
  assert.equal(await plainText(last.page.locator(".count-head")), "The wallet is counted Cash takings: € 500,00");
  assert.equal(await last.page.locator("article [data-wallet-action], article [data-handover]").count(), 0);
  await last.context.close();

  // On the smallest phone: change money is counted first, and the tools for it lie open.
  const small = await open("Geldtaschen", fresh, { width: 320 });
  assert.deepEqual(await lines(small.page), ["First till No change money counted yet Count", "Second till No change money counted yet Count"]);
  assert.ok(await small.page.getByRole("button", { name: "Add wallet", exact: true }).isVisible());
  await check(small.page, "Wallets at 320 pixels");
  await small.page.getByRole("button", { name: "Count opening balance · Second till", exact: true }).click();
  assert.equal(await small.dialog.locator("#entry-title").innerText(), "Count opening balance");
  assert.equal(await small.dialog.locator("[name=Wallet] option:checked").innerText(), "Second till");
  await small.dialog.locator("[name=amount]").fill("50");
  await small.dialog.getByRole("button", { name: "Save", exact: true }).click();
  await small.dialog.waitFor({ state: "detached" });
  assert.deepEqual(await lines(small.page), ["First till No change money counted yet Count", "Second till Change money € 50,00 Count"]);
  await tab(small.page, "Overview").click();
  await small.page.locator(".page-head p").getByText("1 to 2 May " + Y, { exact: true }).waitFor();
  await check(small.page, "An overview at 320 pixels");
  await small.context.close();

  // Reading access sees how the wallets stand, and nothing to press.
  const reading = await open("Geldtaschen", fresh, { who: basic(reader, readerPassword) });
  assert.deepEqual(await lines(reading.page), ["First till No change money counted yet Pending", "Second till Change money € 50,00 Pending"]);
  assert.equal(await reading.page.locator("article [data-wallet-action]").count(), 0);
  await reading.context.close();

  // Without wallets there is no card for them, and the wallets' page offers to add one.
  const without = await open("Veranstaltungen", plain);
  assert.deepEqual(await figures(without.page), ["Income € 312,50", "Expenses € 118,20", "Result so far € 194,30"]);
  assert.equal(await without.page.locator(".wallet-lines").count(), 0);
  await tab(without.page, "Wallets").click();
  await without.page.getByText("No wallets recorded yet.", { exact: true }).waitFor();
  await without.page.getByRole("button", { name: "Add wallet", exact: true }).waitFor();
  await without.context.close();

  // Change money counted for all wallets together is counted together at the end.
  const pooled = await open("Geldtaschen", whole);
  assert.deepEqual(await lines(pooled.page), ["All wallets Change money € 400,00 Count"]);
  await pooled.page.getByRole("button", { name: "Start counting", exact: true }).click();
  assert.equal(await pooled.dialog.locator("[name=field_countScope]").inputValue(), "all");
  await pooled.dialog.locator("[name=amount]").fill("1000");
  await pooled.dialog.getByRole("button", { name: "Save", exact: true }).click();
  await pooled.page.getByText("counted € 1.000,00", { exact: false }).first().waitFor();
  assert.deepEqual(await lines(pooled.page), ["All wallets counted € 1.000,00 · Unconfirmed + € 600,00"]);
  await pooled.context.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS an event on a phone: one line of bar, figures that add up, and a line per wallet from its count to the cashbook");
