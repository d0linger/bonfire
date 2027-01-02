// The general cashbook's overview starts with four figures and the last
// bookings, each a tap or a click away. On a phone the charts are folded and
// the closing buttons stand last; on a computer what matters is on one screen.
// Every name here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data });
const plain = (text) => text.replace(/\s+/g, " ").trim();
const [Y] = await unusedYears(call, 5300, 6000), day = (monthDay) => Y + "-" + monthDay, tag = randomUUID().slice(0, 6);
const year = await call("years", { Name: "Phone exercise " + Y, Starts: day("01-01"), Ends: day("12-31") });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const fair = await call("events", { Name: "Fair " + tag, Year: year.ID, Starts: day("06-01"), Ends: day("06-02") });
for (const e of [ledger, fair]) await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": e.ID });
const send = (e, ...Ops) => call("online?event=" + e.ID, { Ops });
const place = (e, page = "Übersicht") => base + "/#" + page + "/" + year.ID + "/" + e.ID;

// On a computer the last bookings stand in a table right below the figures. A
// click anywhere on a row opens it, as the keyboard does from its text.
async function desk({ page, dialog, parts, audit, hose }) {
  const rows = page.locator(".opens tbody tr"), hash = () => page.evaluate(() => decodeURIComponent(location.hash));
  // The board beside and below each other is one part here, named by what it begins with.
  assert.deepEqual((await parts()).slice(0, 4), ["Financial overview", "kpis row", "To do", "bills"]);
  // Only a kind the amount does not tell is named.
  assert.deepEqual((await rows.allInnerTexts()).map(plain), [
    "18/05/" + Y + " Hall rent € 75,00", "16/05/" + Y + " Fuel −€ 712,00", "14/05/" + Y + " Collection box € 25,00",
    "12/05/" + Y + " Pump service Incoming invoice € 360,00", "10/05/" + Y + " Hose −€ 99,00", "01/02/" + Y + " Membership € 500,00",
  ]);
  await audit("the overview on a computer");
  for (const open of [() => rows.filter({ hasText: "Hose" }).locator("td").nth(2).click(), async () => { await rows.filter({ hasText: "Hose" }).getByRole("button").focus(); await page.keyboard.press("Enter"); }]) {
    await open();
    await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
    assert.match(await hash(), /^#Journal\//);
    await dialog.getByText("Hose", { exact: true }).first().waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-booking-detail")), hose.Target);
    await page.goBack();
    await rows.first().waitFor();
  }
}

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), errors = [];
  const signIn = async (authorization) => assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  await signIn(admin);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), lines = page.locator(".booking-line");
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  const texts = async (selector) => (await page.locator(selector).allInnerTexts()).map(plain);
  const audit = async (what) => {
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
  };
  // The parts in the order they are read, which is the one they are seen in. News are there until read, and the report on
  // last year's donations where another suite left some.
  const parts = () => page.evaluate(() => [...document.querySelectorAll("article > :not(#news, #donors-due)")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height)
    .map((e) => e.id || e.querySelector("h1, h2")?.textContent || e.className));

  // A year without a booking says what is missing right below the figures.
  await page.goto(place(ledger));
  await page.locator(".kpi-note").getByRole("button", { name: "Opening balance missing" }).tap();
  await dialog.locator("#record").waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await lines.count(), 0);
  await page.getByText("No transactions recorded yet.").waitFor();
  // A figure of nought leads to its own list, which says that it is empty.
  await page.locator(".kpi").filter({ hasText: "Income" }).tap();
  await page.getByText("Nothing in this workspace matches the search and filters.").waitFor();
  assert.deepEqual((await texts(".chips .chip")).map((chip) => chip.includes("Income")), [true]);
  await page.goBack();
  await page.getByText("No transactions recorded yet.").waitFor();

  const firm = op("contact", { Date: day("01-01"), Label: "Pump works " + tag }), hose = op("expense", { Date: day("05-10"), Label: "Hose", Amount: 9900, Method: "Karte", Contact: firm.Target });
  await send(ledger, firm, hose,
    op("opening", { Date: day("01-01"), Label: "Opening balance", Amount: 842000 }),
    op("income", { Date: day("02-01"), Label: "Membership", Amount: 50000, Method: "Überweisung" }),
    op("bill", { Date: day("05-12"), Label: "Pump service", Amount: 36000 }),
    op("donation", { Date: day("05-14"), Label: "Collection box", Amount: 2500, Method: "Bar", Status: "Anonym", Contact: firm.Target }),
    op("expense", { Date: day("05-16"), Label: "Fuel", Amount: 71200, Method: "Karte", Fields: { issuer: "Filling station" } }),
    op("income", { Date: day("05-18"), Label: "Hall rent", Amount: 7500, Method: "Bar", Fields: { payer: "Helper " + tag } }));
  await send(fair, op("income", { Date: day("06-01"), Label: "Tickets", Amount: 40000, Method: "Bar" }));
  await page.goto("about:blank");
  await page.goto(place(ledger));
  await lines.first().waitFor();
  await page.locator("details#budget").waitFor();
  await page.locator("#open-events:not([hidden])").waitFor();
  assert.deepEqual(await texts(".kpi"), ["Book balance € 8.209,00", "Income € 600,00", "Expenses € 811,00", "Shortfall −€ 211,00"]);
  assert.equal(await page.locator(".kpi-note").count(), 0);
  assert.deepEqual(await texts(".booking-line"), [
    "Hall rent € 75,00 18/05/" + Y + " · Helper " + tag,
    "Fuel −€ 712,00 16/05/" + Y + " · Filling station",
    // An anonymous donor stays unnamed.
    "Collection box € 25,00 14/05/" + Y + " · Donation",
    "Pump service € 360,00 12/05/" + Y + " · Incoming invoice",
    "Hose −€ 99,00 10/05/" + Y + " · Pump works " + tag,
  ]);
  const order = ["Financial overview", "kpis short", "to-do", "Recent transactions", "open-events", "bills", "trend", "budget", "Account balances", "actions page-end"];
  assert.deepEqual(await parts(), order);
  assert.deepEqual(await texts(".page-end > button"), ["Account reconciliation", "Close fiscal year"]);
  assert.equal(await page.locator(".event-strip, .page-head button").count(), 0);
  await audit("overview");

  // A chart opens on a tap and stays so while the page is drawn anew.
  const chart = page.locator("#trend"), months = chart.locator(".trend-months"), plan = page.locator("#budget");
  assert.deepEqual([await months.isVisible(), await plan.getByRole("button", { name: "Plan the year" }).isVisible()], [false, false]);
  await chart.locator(":scope > summary").tap();
  await months.waitFor();
  await audit("chart");

  // A booking opens over the cashbook that holds it, where it can be corrected; Back leads to the overview.
  await lines.filter({ hasText: "Hose" }).tap();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  assert.match(await page.evaluate(() => decodeURIComponent(location.hash)), /^#Journal\//);
  await dialog.locator('[data-edit="' + hose.Target + '"]').waitFor();
  await dialog.getByRole("button", { name: "Back to entries" }).tap();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-booking-detail")), hose.Target);
  await page.goBack();
  await lines.first().waitFor();
  assert.ok(await months.isVisible());
  await plan.locator("summary").tap();
  await plan.getByRole("button", { name: "Plan the year" }).waitFor();

  // Held sideways it is the same page; a wider screen has the full one, and back.
  await page.setViewportSize({ width: 844, height: 390 });
  assert.deepEqual((await parts()).filter((part) => part !== "news"), order);
  assert.equal(new Set(await page.locator(".kpi").evaluateAll((tiles) => tiles.map((t) => Math.round(t.getBoundingClientRect().bottom)))).size, 1);
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.locator(".board").waitFor();
  await page.locator("#open-events:not([hidden])").waitFor();
  assert.deepEqual([await lines.count(), await page.locator(".kpi-link").count(), await page.locator(".page-head button").count(), await page.locator("details.fold:not(#whats-new), #budget").count()], [0, 4, 3, 0]);
  await desk({ page, dialog, parts, audit, hose });
  // What is to be done, the last bookings, the months and the accounts fit on a computer's screen with the figures. What the
  // installation has to say above the heading, such as of its backups, is left out of it.
  const wide = await browser.newContext({ viewport: { width: 1440, height: 900 } }), screen = await wide.newPage();
  await wide.request.post(base + "/api/login", { headers: { Authorization: admin } });
  await screen.goto(place(ledger));
  await screen.locator("#open-events:not([hidden])").waitFor();
  const ends = await screen.locator(".board > div > section").evaluateAll((all) => {
    const top = document.querySelector("article .page-head").getBoundingClientRect().top;
    return all.map((part) => [part.id, Math.round(part.getBoundingClientRect().bottom - top)]);
  });
  assert.deepEqual(ends.map(([id]) => id), ["to-do", "", "trend", "balances"]);
  assert.ok(ends.every(([, bottom]) => bottom <= 800), "below the screen: " + ends);
  await wide.close();
  await page.setViewportSize({ width: 320, height: 640 });
  await lines.first().waitFor();
  await page.emulateMedia({ colorScheme: "dark" });
  await audit("a narrow phone in the dark");

  // An event's overview keeps its figures with their notes, and its bookings, which open too, below its result.
  await page.goto(place(fair));
  await page.locator(".kpis.four").waitFor();
  assert.equal(await lines.count(), 0);
  assert.equal((await parts()).at(-1), "Recent transactions");
  await page.locator(".opens tbody tr").filter({ hasText: "Tickets" }).tap();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  await page.keyboard.press("Escape");

  // Who may only read has the figures and the bookings, and nothing to close.
  const reader = "reader-" + tag, password = randomUUID();
  await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
  await signIn(basic(reader, password));
  await page.goto("about:blank");
  await page.goto(place(ledger));
  await lines.first().tap();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  assert.equal(await dialog.locator("[data-edit]").count(), 0);
  await page.keyboard.press("Escape");
  await page.goBack();
  await lines.first().waitFor();
  assert.equal(await page.locator(".page-end button, #news button").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
} finally {
  await browser.close();
}
console.log("PASS the overview starts with four figures and the last bookings, which open; a phone folds its charts, a computer has what matters on one screen");
