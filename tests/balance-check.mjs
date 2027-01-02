// The check of the cash on the general cashbook's overview: what the accounts
// hold, read from the statement or counted, beside the book balance. On a
// computer and on a phone. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const plain = (text) => text.replace(/\s+/g, " ").trim();
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });

async function check(y, width, height, phone) {
  const day = (monthDay) => y + "-" + monthDay, tag = randomUUID().slice(0, 6), errors = [];
  const year = await call("years", { Name: "Check exercise " + y, Starts: day("01-01"), Ends: day("12-31") });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), inLedger = { "X-Bonfire-Event": ledger.ID };
  await call("manage", { Action: "accounts", Accounts: false }, 200, inLedger);
  const enter = (o) => call("online?event=" + ledger.ID, { Ops: [o] });
  const book = async (Kind, monthDay, Label, Amount) => {
    const o = { ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: day(monthDay), Label, Amount } };
    await enter(o);
    return o;
  };
  const opening = await book("opening", "01-01", "Opening balance", 100000);
  await book("income", "03-01", "Membership", 20000);
  // An event still open holds takings the cashbook does not know yet.
  const fair = await call("events", { Name: "Fair " + tag, Year: year.ID, Starts: day("06-01"), Ends: day("06-02") });
  await call("online?event=" + fair.ID, { Ops: [{ ID: randomUUID(), Kind: "income", Target: randomUUID(), Base: 0, Data: { Date: day("06-01"), Label: "Tickets", Amount: 9000, Method: "Bar" } }] });
  const held = "Open events still hold € 90,00 that is not part of the book balance.";
  const settled = "If a booking is missing, the difference is settled once it is entered with its date. " + held;
  const names = ["Bank " + tag, "Till " + tag];
  for (const Name of names) {
    const ID = await call("fire-accounts", { Action: "create", Name });
    await call("fire-accounts", { Action: "link", ID: ID.ID || ID, Event: ledger.ID });
  }

  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
  const signIn = async (authorization) => assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
  await signIn(admin);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog"), card = page.locator("#cash-check"), sent = [];
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.url().includes("/api/balance-checks")) sent.push(request.postDataJSON());
  });
  const audit = async (what) => {
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
  };
  const overview = async (monthDay) => {
    await page.clock.setFixedTime(new Date(day(monthDay) + "T12:00:00Z"));
    await page.goto("about:blank");
    await page.goto(base + "/#Übersicht/" + year.ID + "/" + ledger.ID);
  };
  const says = (text) => page.waitForFunction(([place, wanted]) => document.querySelector(place)?.textContent.replace(/\s+/g, " ").includes(wanted), ["#cash-check", text]);
  // On a computer the button stands beside the panel's heading, on a phone last: read as on a phone.
  const lines = async () => {
    const text = plain(await card.innerText()), head = phone ? "" : plain(await card.locator(".panel-head").innerText());
    assert.ok(text.startsWith(head) && (phone || head.startsWith("Account balances ")), text);
    return phone ? text : text.slice(head.length + 1) + " " + head.slice("Account balances ".length);
  };
  // What the opened entry form starts with. It is saved, and the server has it.
  const record = dialog.locator("#record");
  const enterRecord = async (...wanted) => {
    await record.waitFor();
    assert.deepEqual([await dialog.locator("[name=type]").inputValue(), ...(await record.evaluate(({ elements: e }) => [e.Date.value, e.Label.value, e.amount.value]))], wanted);
    const answer = page.waitForResponse((r) => r.url().includes("/api/online") && r.request().postDataJSON()?.Ops?.length);
    await record.locator("button:not([type=button]):not([data-next])").click();
    assert.equal((await answer).status(), 200);
    await dialog.waitFor({ state: "hidden" });
    // Another address is not opened while the save still runs.
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  };

  // Before the first check the card has the opening balance, as ever.
  await overview("06-15");
  const start = page.getByRole("button", { name: "Check the cash", exact: true });
  await start.waitFor();
  assert.equal(await lines(), "Opening balance € 1.000,00 Check the cash");
  await start.click();
  const result = dialog.locator(".balance-row").last();
  assert.equal(plain(await dialog.locator(".balance-row").first().innerText()), "Book balance € 1.200,00");
  await dialog.getByLabel(names[0]).fill("1000");
  assert.equal(plain(await result.innerText()), "Difference —");
  await dialog.getByLabel(names[1]).fill("150,00");
  assert.equal(plain(await result.innerText()), "Difference −€ 50,00");
  await audit("check form");

  // The answer to the first try is lost: the form stays, and saving again is the same check.
  const save = dialog.getByRole("button", { name: "Save check" });
  const loseAnswer = async () => {
    await page.route("**/api/balance-checks", async (route) => {
      await route.fetch();
      await route.abort();
    }, { times: 1 });
    await save.click();
    await dialog.locator(".entry-error", { hasText: "its answer was lost" }).waitFor();
    assert.ok(await dialog.isVisible());
  };
  await loseAnswer();
  assert.equal(await dialog.getByLabel(names[1]).inputValue(), "150,00");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  await says("less than the book balance");
  const again = page.getByRole("button", { name: "Check the cash again" }), focused = (button) => button.evaluate((b) => b === document.activeElement);
  assert.ok(await focused(again));
  const shown = names[0] + " € 1.000,00 " + names[1] + " € 150,00 Total € 1.150,00 ";
  assert.equal(await lines(), shown + "€ 50,00 less than the book balance checked on 15/06/" + y + " book balance then € 1.200,00 " + settled +
    " No entry explains just this amount; several things at once may. Checked: open invoices, entered twice, income of this amount, digits swapped, expense instead of income. Check the cash again");
  await card.locator(".cash-check").scrollIntoViewIfNeeded();
  await audit("difference");

  // Two receipts were missing: one of an earlier day, one of the day itself.
  await book("expense", "05-02", "Fuel", 3000);
  await overview("06-15");
  await says("€ 20,00 less than the book balance");
  await says(held);
  // The rest is just what an open invoice is about. Its payment starts with the day of the check, also later.
  await book("bill", "06-10", "Stamps", 2000);
  await overview("06-18");
  const hints = card.locator(".look-here li");
  await hints.first().waitFor();
  await says(held);
  assert.equal(await lines(), shown + "€ 20,00 less than the book balance checked on 15/06/" + y + " book balance then € 1.170,00 " + settled +
    " Look here Stamps · 10/06/" + y + " · € 20,00 Open invoice of just this amount. Already paid, but not entered here yet? Pay" +
    " Also checked, without a hit: entered twice, income of this amount, digits swapped, expense instead of income. Check the cash again");
  await card.locator(".look-here").scrollIntoViewIfNeeded();
  await audit("open invoice");
  await hints.getByRole("button", { name: "Pay · Stamps · € 20,00" }).click();
  await enterRecord("expense", day("06-15"), "Stamps", "20,00");
  await overview("06-18");
  await says("Matches the book balance");
  assert.equal(await lines(), shown + "Matches the book balance checked on 15/06/" + y + " Check the cash again");
  await audit("agreement");

  // What is booked from then on is new and leaves the check as it was, on the same day too.
  await book("expense", "06-15", "Paper", 500);
  await overview("06-15");
  await says("1 booking since");
  await book("income", "06-20", "Collection", 7000);
  await overview("06-21");
  await says("2 bookings since");
  assert.equal(await lines(), shown + "Matches the book balance checked on 15/06/" + y + " 2 bookings since Check the cash again");
  await again.click();
  assert.equal(plain(await dialog.locator(".balance-row").first().innerText()), "Book balance € 1.215,00");
  await dialog.getByLabel(names[0]).fill("1000+7");
  await dialog.getByLabel(names[1]).fill("150");
  // Corrected after a lost answer, it is another check, and the corrected one counts.
  await loseAnswer();
  await dialog.getByLabel(names[0]).fill("1000+65");
  assert.equal(plain(await result.innerText()), "Difference € 0,00");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(sent.length, 4);
  assert.notEqual(sent[2].ID, sent[3].ID);
  await says("checked on 21/06/" + y);
  assert.equal(await lines(), names[0] + " € 1.065,00 " + names[1] + " € 150,00 Total € 1.215,00 Matches the book balance checked on 21/06/" + y + " Check the cash again");

  // More than the books say: money that came in already, or an expense that was never paid.
  await book("expense", "05-04", "Tickets", 3000);
  await book("sponsorship", "06-02", "Banner", 3000);
  await overview("06-21");
  await again.click();
  await dialog.getByLabel(names[0]).fill("1000+65");
  await dialog.getByLabel(names[1]).fill("150");
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  await says("€ 30,00 more than the book balance");
  assert.deepEqual((await hints.allInnerTexts()).map(plain), [
    "Banner · 02/06/" + y + " · € 30,00 Open receivable of just this amount. Already received, but not entered here yet? Record payment",
    "Tickets · 04/05/" + y + " · € 30,00 Expense of just this amount. Has it really been paid? Open entry",
    "Fuel · 02/05/" + y + " · € 30,00 Expense of just this amount. Has it really been paid? Open entry",
  ]);
  await audit("entries that fit");
  // An entry opens where it can be corrected, and Back leads to the hints.
  await hints.getByRole("button", { name: "Open entry · Fuel · € 30,00" }).click();
  await dialog.getByRole("heading", { name: "Booking details" }).waitFor();
  assert.match(plain(await dialog.innerText()), /Fuel/);
  await dialog.getByRole("button", { name: "Back to entries" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.goBack();
  await hints.getByRole("button", { name: "Record payment · Banner · € 30,00" }).click();
  await enterRecord("payment", day("06-21"), "Banner", "30,00");
  await overview("06-21");
  await says("Matches the book balance");
  assert.equal(await hints.count(), 0);

  // Before the day of the opening balance there is no book balance to differ from.
  const starts = (monthDay, Base) => enter({ ...opening, ID: randomUUID(), Base, Data: { ...opening.Data, Date: day(monthDay), Note: "Day of the opening balance" } });
  await starts("06-30", 1);
  await overview("06-21");
  await again.click();
  for (const name of names) await dialog.getByLabel(name).fill("100");
  assert.deepEqual((await dialog.locator(".balance-row").allInnerTexts()).map(plain), ["Book balance Pending", "Difference —"]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await starts("01-01", 2);

  // Outside the fiscal year nothing is offered, and the last check stays.
  await page.clock.setFixedTime(new Date(y + 1 + "-01-02T12:00:00Z"));
  await page.goto("about:blank");
  await page.goto(base + "/#Übersicht/" + year.ID + "/" + ledger.ID);
  await says("checked on 21/06/" + y);
  assert.equal(await again.count(), 0);

  // Who may only read sees the card as before and is told nothing of the checks.
  const reader = "checker-" + tag, password = randomUUID();
  await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
  await signIn(basic(reader, password));
  const cash = async () => (await (await context.request.post(base + "/api/online?event=" + ledger.ID, { data: { Ops: [] } })).json()).cash;
  assert.equal(await cash(), undefined);
  await overview("06-21");
  const balances = page.locator("section", { has: page.getByRole("heading", { name: "Account balances" }) }).last();
  await balances.getByText("Opening balance").waitFor();
  await page.waitForLoadState("networkidle");
  assert.equal(await card.count(), 0);

  // With account assignment the books hold each account's balance themselves.
  await signIn(admin);
  assert.equal((await cash()).Check.Day, day("06-21"));
  await call("manage", { Action: "accounts", Accounts: true }, 200, inLedger);
  await overview("06-21");
  await balances.getByText("Opening balance").waitFor();
  await page.waitForLoadState("networkidle");
  assert.equal(await card.count(), 0);
  assert.equal(await cash(), undefined);
  assert.deepEqual(errors, []);
  await context.close();
}

try {
  const years = await unusedYears(call, 1981, 2015, 2);
  await Promise.all([check(years[0], 1360, 900, false), check(years[1], 390, 844, true)]);
} finally {
  await browser.close();
}
console.log("PASS the accounts are checked against the book balance, and what was missing settles a difference");
