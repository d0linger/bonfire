// The general cashbook's overview draws income and expenses per month of the
// fiscal year, with each event's result. The months add up to the Income and
// Expenses tiles, a table for screen readers carries the same figures, a
// reporting period narrows the chart to its months, a cashbook without
// bookings still lists the event results, and the chart fits a phone in both
// schemes. On a computer the empty months still to come are left out from the
// seventh on, and the table and the events stand behind one line.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
// A fiscal year of its own, unused before, so that the sums hold when this
// suite runs again on the same stack.
const taken = new Set((await call("years")).map((y) => y.Starts.slice(0, 4)));
let chartYear = 0;
while (!chartYear || taken.has(String(chartYear))) chartYear = 5000 + Math.floor(Math.random() * 1000);
const day = (monthDay) => chartYear + "-" + monthDay;
const starts = day("01-01"), ends = day("12-31");
const year = await call("years", { Name: "Chart practice " + chartYear, Starts: starts, Ends: ends });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
// A new fiscal year takes over the account mode of the one before; this one keeps no accounts.
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
// The chart spans the cashbook's dates, which are the fiscal year's.
assert.deepEqual([ledger.Starts, ledger.Ends], [starts, ends]);
const fair = await call("events", { Year: year.ID, Name: "Chart fair " + randomUUID().slice(0, 6), Starts: day("06-20"), Ends: day("06-20") });
const op = (Kind, Date, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date, Label: "Synthetic " + Kind, ...Data } });
const period = op("period", day("03-01"), { To: day("03-31"), Label: "March review" });
await call("online?event=" + ledger.ID, {
  Ops: [
    op("income", day("01-15"), { Amount: 10000, Method: "Bar" }),
    op("income", day("03-02"), { Amount: 5000, Method: "Bar" }),
    op("expense", day("03-20"), { Amount: 2500, Method: "Bar" }),
    period,
  ],
});
await call("online?event=" + fair.ID, {
  Ops: [op("income", day("06-20"), { Amount: 4000, Method: "Bar" }), op("expense", day("06-20"), { Amount: 1000, Method: "Bar" })],
});
// A second event whose result has a longer amount: its bar starts where the
// fair's does.
const dinner = await call("events", { Year: year.ID, Name: "Chart dinner " + randomUUID().slice(0, 6), Starts: day("09-12"), Ends: day("09-12") });
await call("online?event=" + dinner.ID, { Ops: [op("income", day("09-12"), { Amount: 1234567, Method: "Bar" })] });
// A second fiscal year whose cashbook has no bookings of its own: its
// overview lists the event results alone, loaded after the page.
let quietYear = 0;
while (!quietYear || quietYear === chartYear || taken.has(String(quietYear))) quietYear = 5000 + Math.floor(Math.random() * 1000);
const quiet = await call("years", { Name: "Chart quiet " + quietYear, Starts: quietYear + "-01-01", Ends: quietYear + "-12-31" });
const quietLedger = (await call("events?year=" + quiet.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": quietLedger.ID });
const quietFair = await call("events", { Year: quiet.ID, Name: "Quiet fair " + randomUUID().slice(0, 6), Starts: quietYear + "-07-04", Ends: quietYear + "-07-04" });
await call("online?event=" + quietFair.ID, { Ops: [op("income", quietYear + "-07-04", { Amount: 3000, Method: "Bar" })] });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const money = (text) => Math.round(Number(text.replace("−", "-").replace(/[^\d,-]/g, "").replace(",", ".")) * 100);
async function open(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator(".trend").waitFor();
  return { context, page };
}
async function check(page, where, months) {
  const chart = page.locator(".trend");
  assert.equal(await chart.locator(".trend-months > li").count(), months, where);
  if (months < 12) await chart.getByText("Figures per month and event", { exact: true }).click();
  const cells = await chart.locator("table tbody tr").evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent)));
  assert.equal(cells.length, months, where);
  // The Income tile, by its own label: the result tile's note also says "Income".
  const tile = page.locator(".kpi").filter({ has: page.locator("span", { hasText: /^Income$/ }) });
  const income = await tile.locator("strong").innerText();
  const expenses = await page.locator(".kpi").filter({ has: page.locator("span", { hasText: /^Expenses$/ }) }).locator("strong").innerText();
  assert.equal(cells.reduce((n, c) => n + money(c[0]), 0), money(income), where + ": income");
  assert.equal(cells.reduce((n, c) => n + money(c[1]), 0), money(expenses), where + ": expenses");
  assert.equal(cells.reduce((n, c) => n + money(c[0]), 0), 15000, where);
  const event = chart.locator(".trend-events li").filter({ hasText: fair.Name });
  assert.match(await event.innerText(), where.startsWith("390") ? /50,00/ : /30,00/);
  // Every event's bar starts on the same zero line, whatever its amount.
  const bars = await chart.locator(".trend-events svg").evaluateAll((list) => list.map((svg) => {
    const box = svg.getBoundingClientRect();
    return [Math.round(box.left), Math.round(box.width)];
  }));
  assert.ok(bars.length > 1, where + ": two event results at least");
  assert.ok(bars.every(([left, width]) => left === bars[0][0] && width === bars[0][1]), where + ": event bars of different start or width " + JSON.stringify(bars));
  // The line under the bars shows one month, the one marked in the chart.
  const selected = await chart.locator(".trend-months > li.selected").getAttribute("data-month");
  assert.equal(await chart.locator(".trend-detail:not([hidden])").count(), 1, where);
  assert.equal(await chart.locator(".trend-detail:not([hidden])").getAttribute("data-month"), selected, where);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the screen.");
  assert.ok(await chart.evaluate((c) => c.scrollWidth <= c.clientWidth + 1), where + ": the chart overflows its panel.");
  const report = await new AxeBuilder({ page }).include(".trend").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}

// The quiet year's overview, opened by its address in the same tab.
async function checkQuiet(page, where, said) {
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + quiet.ID + "/" + quietLedger.ID);
  const event = page.locator(".trend-alone .trend-events li").filter({ hasText: quietFair.Name });
  await event.waitFor();
  assert.match(await event.innerText(), /30,00/, where);
  // One open event is named without repeating the sum.
  assert.match((await page.locator("#open-events").innerText()).replace(/\s+/g, " "), new RegExp("^" + said[0] + " " + quietFair.Name + " · " + said[1] + ".* € 30,00$"), where);
  assert.equal(await page.locator(".trend-months").count(), 0, where);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the screen.");
  const report = await new AxeBuilder({ page }).include(".trend-alone").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}

try {
  const desk = await open({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  await check(desk.page, "1360 light", 6);
  // The line under the bars follows the pointer, and returns to the month
  // clicked last when the pointer leaves the chart; nothing floats over it.
  const line = desk.page.locator(".trend-detail:not([hidden])");
  const month = desk.page.locator(".trend-months > li").nth(5);
  await month.hover();
  await desk.page.waitForFunction(() => document.querySelector(".trend-detail:not([hidden])")?.dataset.month === "5");
  assert.match(await line.innerText(), /Jun|Juni/);
  assert.match((await line.innerText()).replace(/\s+/g, " "), /Income € 0,00 Expenses € 0,00$/);
  // June has no bookings, so its line leads nowhere.
  assert.equal(await line.locator("button").count(), 0);
  await month.click();
  await desk.page.locator(".trend-months > li").nth(2).hover();
  await desk.page.waitForFunction(() => document.querySelector(".trend-detail:not([hidden])")?.dataset.month === "2");
  await desk.page.locator(".trend-legend").hover();
  await desk.page.waitForFunction(() => document.querySelector(".trend-detail:not([hidden])")?.dataset.month === "5");
  assert.equal(await desk.page.locator(".trend-months > li.selected").getAttribute("data-month"), "5");
  // What the open events hold beside the cashbook is a line of its balances,
  // with each event's part and a way to it.
  const held = desk.page.locator("#open-events");
  assert.equal(money(await held.locator(":scope > strong").innerText()), 1237567);
  assert.match(await held.innerText(), /30,00/);
  await held.getByText("not in the book balance yet").waitFor();
  assert.deepEqual((await held.getByRole("button").allInnerTexts()).sort(), [dinner.Name, fair.Name].sort());
  // A reporting period narrows the chart to its months and leaves out the events.
  await desk.page.locator("select[name=overview-period]").selectOption(period.Target);
  await desk.page.waitForFunction(() => document.querySelectorAll(".trend-months > li").length === 1);
  assert.equal(await desk.page.locator(".trend-events").count(), 0);
  assert.equal(await held.count(), 0);
  // The table sits in a closed details box: its text, not its rendering.
  const cells = (await desk.page.locator(".trend table tbody tr").first().locator("td").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
  assert.equal(cells[0], "€ 50,00");
  assert.equal(cells[1], "€ 25,00");
  // A booking in the event since shows once the chart is drawn again.
  await call("online?event=" + fair.ID, { Ops: [op("income", day("06-21"), { Amount: 2000, Method: "Bar" })] });
  await desk.page.locator("select[name=overview-period]").selectOption("");
  await desk.page.getByText("Figures per month and event", { exact: true }).click();
  await desk.page.locator(".trend .trend-events li").filter({ hasText: fair.Name }).filter({ hasText: "50,00" }).waitFor();
  await held.locator(":scope > strong").filter({ hasText: "12.395,67" }).waitFor();
  // A month with bookings leads to them: March, clicked and so kept in the
  // line, opens the cashbook on its days, which the chips name.
  await desk.page.locator(".trend-months > li").nth(2).click();
  await desk.page.locator(".trend-detail:not([hidden]) button").click();
  await desk.page.locator(".journal tbody tr").first().waitFor();
  assert.equal(await desk.page.locator(".journal tbody tr").count(), 2);
  assert.deepEqual(await desk.page.locator(".chips .chip").allInnerTexts(), ["From: 01/03/" + chartYear, "To: 31/03/" + chartYear]);
  await checkQuiet(desk.page, "1360 light, no cashbook bookings", ["In open events", "not in the book balance yet"]);
  // The name leads to the event.
  await desk.page.locator("#open-events").getByRole("button", { name: quietFair.Name, exact: true }).click();
  await desk.page.waitForFunction((id) => location.hash.endsWith(id), quietFair.ID);
  await desk.context.close();

  // On a phone the chart is folded to its title until that is tapped.
  const phone = await open({ viewport: { width: 390, height: 844 }, colorScheme: "dark", isMobile: true, hasTouch: true });
  assert.equal(await phone.page.locator(".trend-months").isVisible(), false);
  await phone.page.locator("#trend > summary").tap();
  await phone.page.locator(".trend-months").waitFor();
  await check(phone.page, "390 dark", 12);
  // Each open event has a line of its own there, apart enough for a finger.
  const lines = await phone.page.locator("#open-events button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.bottom)]));
  assert.ok(lines.length === 2 && lines[1][0] - lines[0][1] >= 4, "The names of the open events touch: " + lines);
  // Without a pointer that hovers, a tap shows a month's figures in the line
  // under the bars, and they stay there.
  assert.equal(await phone.page.evaluate(() => matchMedia("(hover: hover)").matches), false);
  const tapped = phone.page.locator(".trend-months > li").nth(5);
  await tapped.tap();
  await phone.page.waitForFunction(() => document.querySelector(".trend-detail:not([hidden])")?.dataset.month === "5");
  await tapped.tap();
  assert.equal(await phone.page.locator(".trend-detail:not([hidden])").getAttribute("data-month"), "5");
  await checkQuiet(phone.page, "390 dark, no cashbook bookings", ["Still in open events", "not handed over"]);
  await phone.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS cashbook chart per month adds up to the tiles, event results as the event list counts them and kept current, a reporting period's months, event results alone where the cashbook has no bookings, 390 and 1360 pixels in both schemes");
} finally {
  await browser.close();
}
