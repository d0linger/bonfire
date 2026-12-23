// The way from one fiscal year to the next for a general cashbook kept without
// account assignment: the carry names the accounts that keep the opening
// balance entered by hand, and after the prior year was corrected the total and
// the accounts take its new closing balances, each only on request. An opening
// balance that is to differ is unlinked from the prior year. Synthetic data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear, openPage } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { countID } from "../web/domain.js";

const url = disposableURL();
const call = await onlineClient();
const [first, second, third, fourth] = await unusedYears(call, 1810, 1890, 4);
const year = (n) => call("years", { Name: "Übertrag " + n, Starts: n + "-01-01", Ends: n + "-12-31" });
const ledgerOf = async (y) => (await call("events?year=" + y.ID)).find((e) => e.General).ID;
const balances = async (y) => new Map((await call("year-balances?year=" + y.ID)).map((b) => [b.ID, b]));

const before = await year(first), ledger = await ledgerOf(before);
const accounts = {};
for (const name of ["Übungsbank", "Übungskasse", "Übungssparbuch"]) {
  accounts[name] = await call("fire-accounts", { Action: "create", Name: name + " " + randomUUID().slice(0, 8) });
  await call("fire-accounts", { Action: "link", ID: accounts[name], Event: ledger });
}
// The cashbook's total and what the accounts hold, first and again after a correction.
const targets = { opening: randomUUID(), actual: randomUUID() };
async function closeYear(version, held) {
  const total = Object.values(held).reduce((n, v) => n + v, 0);
  for (const [name, amount] of Object.entries(held))
    await call("fire-accounts", { Action: "count", Year: before.ID, ID: accounts[name], Revision: version - 1, Opening: amount, Actual: amount });
  const entry = (kind, day) => ({ ID: randomUUID(), Target: targets[kind], Kind: kind, Base: version - 1,
    Data: { Label: "Übungsbestand", Date: first + day, Amount: total, Note: "Übungskorrektur" } });
  await call("online?event=" + ledger, { Ops: [entry("opening", "-01-01"), entry("actual", "-12-31")] });
  await call("online?event=" + ledger, { Action: "Geschäftsjahr abschließen" });
}
await closeYear(1, { Übungsbank: 10000, Übungskasse: 2000, Übungssparbuch: 3000 });

const after = await year(second), next = await ledgerOf(after);
await call("fire-accounts", { Action: "count", Year: after.ID, ID: accounts.Übungskasse, Revision: 0, Opening: 1900, Actual: null });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const dialog = page.locator("dialog[open]");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  await page.goto(url);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch summary").waitFor();
  await chooseFiscalYear(page, after.ID);

  // The carry fills the accounts without an opening balance and names the one that keeps its own.
  await page.getByRole("button", { name: "Opening balance missing" }).first().click();
  await page.getByRole("radio", { name: "Carry forward from prior year" }).check();
  const carry = page.locator("#year-carry");
  await carry.waitFor();
  const lists = await carry.locator("ul").allInnerTexts();
  assert.equal(lists.length, 2);
  assert.match(lists[0], /Übungsbank[^]*100,00[^]*Übungssparbuch[^]*30,00/);
  assert.match(lists[1], /Übungskasse[^]*19,00 · Prior-year closing balance: [^]*20,00/);
  await carry.getByRole("button", { name: "Carry forward opening balance" }).click();
  await carry.waitFor({ state: "detached" });
  let now = await balances(after);
  assert.deepEqual(Object.values(accounts).map((id) => now.get(id).Opening), [10000, 1900, 3000]);

  // The prior year is corrected afterwards: the bank account held more.
  await call("manage", { Action: "year-reopen", Reason: "Übungsnachtrag" }, 200, { "X-Bonfire-Event": ledger });
  assert.equal((await balances(after)).get(accounts.Übungsbank).OpeningStale, true);
  await closeYear(2, { Übungsbank: 12500, Übungskasse: 2000, Übungssparbuch: 3000 });

  // The closing page names the accounts and leads to their balances.
  await openPage(page, "Closing");
  const checks = page.locator("#closing-checks");
  const issue = checks.locator("li").filter({ hasText: "Review these carried opening balances before closing" });
  await issue.waitFor();
  assert.match(await issue.innerText(), /Übungsbank/);
  await issue.getByRole("button", { name: "Review accounts" }).click();
  const row = (name) => dialog.getByRole("row").filter({ hasText: name });
  assert.match(await row("Übungsbank").innerText(), /100,00[^]*Prior-year closing balance: [^]*125,00/);
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/stale.png" });
  await button("Take over prior-year balances").click();
  const take = page.locator("#prior-balances");
  await take.waitFor();
  assert.ok(await take.getByRole("checkbox", { name: /Übungsbank/ }).isChecked());
  assert.ok(!(await take.getByRole("checkbox", { name: /Übungskasse/ }).isChecked()), "A balance entered by hand is replaced without being ticked.");
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/take-over.png" });
  await button("Take over selected balances").click();
  await take.waitFor({ state: "detached" });
  await row("Übungsbank").waitFor();
  now = await balances(after);
  assert.deepEqual(Object.values(accounts).map((id) => [now.get(id).Opening, now.get(id).OpeningStale]), [[12500, false], [1900, false], [3000, false]]);
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/accounts.png" });
  // The one entered by hand follows once it is ticked.
  await button("Take over prior-year balances").click();
  await take.getByRole("checkbox", { name: /Übungskasse/ }).check();
  // The figures cannot be loaded once after it is stored: trying again loads them.
  await page.route("**/api/year-balances?*", (route) => route.fulfill({ status: 503, body: "Übungsausfall" }), { times: 1 });
  await button("Take over selected balances").click();
  await dialog.getByText("Übungsausfall").waitFor();
  await button("Take over selected balances").click();
  await take.waitFor({ state: "detached" });
  await row("Übungskasse").waitFor();
  assert.equal(await button("Take over prior-year balances").count(), 0);
  await page.keyboard.press("Escape");

  // The cashbook's own opening balance offers the total of the new closing.
  await page.locator("#closing-records").getByRole("row").filter({ hasText: "Prior-year opening balance" })
    .getByRole("button", { name: "Edit", exact: true }).click();
  await dialog.getByText("The prior-year closing now shows").waitFor();
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/total.png" });
  await button("Use this amount").click();
  assert.equal(await dialog.locator("[name=amount]").inputValue(), "175,00");
  await dialog.getByLabel("Reason for correction").fill("Übungskorrektur");
  await page.locator("#record button:not([type=button]):not([data-next])").click();
  await page.locator("#record").waitFor({ state: "detached" });
  const carryIssue = async () =>
    /prior-year closing has changed|carried opening balances/.test(JSON.stringify(await call("online?event=" + next, { ClosingPreview: true })));
  assert.equal(await carryIssue(), false);

  // Another amount stops the closing until the opening balance is unlinked from the prior year.
  const stored = async () => (await call("online?event=" + next, {})).entries.find((r) => r.Kind === "opening");
  const save = page.locator("#record button:not([type=button]):not([data-next])");
  const edit = async (unlink) => {
    await page.locator("#closing-records").getByRole("row").filter({ hasText: "Prior-year opening balance" })
      .getByRole("button", { name: "Edit", exact: true }).click();
    await dialog.locator("[name=amount]").fill("170,00");
    await dialog.getByLabel("Reason for correction").fill("Übungskorrektur");
    if (unlink) {
      await dialog.getByText("The prior-year closing now shows").waitFor();
      const unlinked = dialog.getByRole("checkbox", { name: "Unlink from the prior-year closing" });
      await unlinked.check();
      // Another person saves the entry first: comparing both names the choice and leaves it to be made again.
      const { ID, Revision, Data } = await stored();
      await call("online?event=" + next, { Ops: [{ ID: randomUUID(), Target: ID, Kind: "opening", Base: Revision,
        Data: { Label: Data.Label, Date: Data.Date, Amount: Data.Amount, Note: "Übungskorrektur" } }] });
      await save.click();
      await button("Compare current entry").click();
      await dialog.getByText("Current: Off · Your draft: On").waitFor();
      assert.ok((await dialog.locator(".entry-status dt").allInnerTexts()).includes("Unlink from the prior-year closing"));
      assert.equal(await unlinked.isChecked(), false);
      await unlinked.check();
      await dialog.getByLabel("Reason for correction").fill("Übungskorrektur");
      if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/unlink.png" });
    }
    await save.click();
    await page.locator("#record").waitFor({ state: "detached" });
  };
  await edit(false);
  assert.equal(await carryIssue(), true);
  await checks.getByText("do not add up to the prior-year closing").waitFor();
  await edit(true);
  assert.equal(await carryIssue(), false);
  const opening = await stored();
  assert.equal(opening.Data.Amount, 17000);
  for (const name of ["yearSource", "yearStamp", "yearPeriod", "unlinkClosing"]) assert.ok(!opening.Data.Fields?.[name], name);

  // An account keeps its opening balance the same way.
  await call("manage", { Action: "year-reopen", Reason: "Übungsnachtrag" }, 200, { "X-Bonfire-Event": ledger });
  await page.reload();
  await issue.getByRole("button", { name: "Review accounts" }).click();
  await row("Übungsbank").getByRole("button", { name: "Record balances" }).click();
  const kind = dialog.getByLabel("Opening balance", { exact: true });
  assert.equal(await kind.inputValue(), "count");
  await kind.selectOption({ label: "Manual, unlinked from the prior-year closing" });
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/unlink-account.png" });
  await button("Save balances").click();
  await page.locator("#fire-count").waitFor({ state: "detached" });
  now = await balances(after);
  assert.deepEqual(Object.values(accounts).map((id) => [now.get(id).Opening, now.get(id).OpeningStale]), [[12500, false], [2000, true], [3000, true]]);

  // With account assignment an opening balance holds one account's part of the
  // closing: the form names each account and never offers the total for one.
  const fest = async (y) => (await call("events", { Year: y.ID, Name: "Übungsfest " + y.Name, Starts: y.Starts, Ends: y.Ends })).ID;
  const from = await fest(before), to = await fest(after);
  const at = (event) => ({ "X-Bonfire-Event": event });
  const op = (Kind, Label, Data) => ({ ID: randomUUID(), Target: randomUUID(), Kind, Data: { Label, ...Data } });
  const accountOf = async (event, name, y) => {
    const entry = op("account", name, { Date: y.Starts });
    await call("online?event=" + event, { Ops: [entry] });
    return entry.Target;
  };
  const hold = (Account, Amount) => call("online?event=" + from, { Ops: [op("opening", "Übungsbestand", { Date: before.Starts, Account, Amount }),
    op("actual", "Übungsbestand", { Date: before.Ends, Account, Amount })] });
  for (const event of [from, to]) await call("manage", { Action: "accounts", Accounts: true }, 200, at(event));
  const bank = await accountOf(from, "Übungsgiro", before), carriedTo = await accountOf(to, "Übungsgiro", after);
  await hold(bank, 10000);
  await call("online?event=" + from, { Action: "Abschluss" });
  const [line] = await call("manage", { Action: "year-carry" }, 200, at(to));
  await call("manage", { Action: "year-carry", Target: from, Stamp: line.Stamp, AccountMap: { [bank]: carriedTo } }, 200, at(to));
  await call("manage", { Action: "reopen", Reason: "Übungsnachtrag" }, 200, at(from));
  await hold(await accountOf(from, "Übungslade", before), 3000);
  await call("online?event=" + from, { Action: "Abschluss" });
  // Loaded afresh: with a dialog open, an address typed on the page only closes that.
  await page.goto("about:blank");
  await page.goto(url + "/#Perioden/" + after.ID + "/" + to);
  await page.locator("#closing-records").getByRole("row").filter({ hasText: "Prior-year opening balance" })
    .getByRole("button", { name: "Edit", exact: true }).click();
  await dialog.locator(".booking-target").getByText("Übungsfest").waitFor();
  const hint = dialog.getByText("The prior-year closing now shows");
  await hint.waitFor();
  for (const part of [/Übungsgiro \S+ 100,00/, /Übungslade \S+ 30,00/]) assert.match((await hint.innerText()).replace(/\s/g, " "), part);
  assert.equal(await button("Use this amount").count(), 0);
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/accounts-hint.png" });
  // An opening carried from a period closing keeps its link the same way: an
  // edit says so until it unlinks the opening.
  const own = await year(third), book = await ledgerOf(own);
  const day = (n) => own.Starts.slice(0, 8) + n;
  const period = op("period", "Übungszeitraum", { Date: day("01"), To: day("10") });
  const fair = (await call("events", { Name: "Übungsmarkt", Year: own.ID, Starts: own.Starts, Ends: own.Ends })).ID;
  await call("online?event=" + fair, { Ops: [op("opening", "Übungsbestand", { Date: day("01"), Amount: 700 }), op("actual", "Übungsbestand", { Date: day("10"), Amount: 700 })] });
  await call("online?event=" + book, { Ops: [period, op("opening", "Übungsbestand", { Date: day("01"), Amount: 4000 }), op("actual", "Übungsbestand", { Date: day("10"), Amount: 4000 })] });
  const previous = await call("manage", { Action: "period-close", Target: period.Target }, 200, at(book));
  await call("online?event=" + book, { Ops: [op("opening", "Übungsübertrag", { Date: day("11"), Amount: 4000, Fields: { previous } }), op("expense", "Übungsausgabe", { Date: day("15"), Amount: 500 })] });
  // The balance observed in the approved period stays with it: confirming the
  // balance for the later posting records one of its own.
  await page.goto("about:blank");
  await page.goto(url + "/#Perioden/" + own.ID + "/" + book);
  await page.locator('[data-act="reconfirmActual"]').first().click();
  await dialog.locator("#record").waitFor();
  assert.equal(await dialog.locator("[name=Date]").inputValue(), day("15"));
  assert.equal(await dialog.locator("[name=type]").inputValue(), "actual");
  assert.equal(await dialog.getByLabel("Reason for correction").count(), 0);
  await dialog.locator("[name=amount]").fill("35,00");
  if (await dialog.locator("[name=Label]").inputValue() === "") await dialog.locator("[name=Label]").fill("Übungsbestand danach");
  await dialog.locator("#record button:not([type=button])").click();
  await page.locator("#record").waitFor({ state: "detached" });
  assert.deepEqual((await call("online?event=" + book, {})).entries.filter((r) => r.Kind === "actual").map((r) => [r.Data.Date, r.Data.Amount, r.Revision]).sort(),
    [[day("10"), 4000, 1], [day("15"), 3500, 1]]);
  await page.locator("#closing-verdict:not([hidden])").waitFor();
  assert.equal(await page.locator('[data-act="reconfirmActual"]').count(), 0);
  await page.goto("about:blank");
  await page.goto(url + "/#Perioden/" + own.ID + "/" + book);
  await page.locator("#closing-records").getByRole("row").filter({ hasText: "Übungsübertrag" }).getByRole("button", { name: "Edit", exact: true }).click();
  await dialog.getByLabel("Amount").fill("41,00");
  await dialog.getByLabel("Reason for correction").fill("Übungskorrektur");
  const saveRecord = dialog.locator("#record button:not([type=button])");
  await saveRecord.click();
  await dialog.getByText("is linked to the period closing").waitFor();
  await dialog.getByRole("checkbox", { name: "Unlink from the period closing" }).check();
  if (process.env.BONFIRE_SCREENSHOTS) await page.screenshot({ path: process.env.BONFIRE_SCREENSHOTS + "/unlink-period.png" });
  await saveRecord.click();
  await page.locator("#record").waitFor({ state: "detached" });
  const freed = (await call("online?event=" + book, {})).entries.find((r) => r.Kind === "opening" && r.Data.Label === "Übungsübertrag");
  assert.deepEqual([freed.Data.Amount, freed.Data.Fields?.previous, freed.Data.Fields?.unlinkClosing], [4100, undefined, undefined]);
  // The carry form, filled in as a user would; gives the openings of that day.
  const carryInto = async (fiscal, space, period) => {
    await page.goto("about:blank");
    await page.goto(url + "/#Perioden/" + fiscal.ID + "/" + space);
    await page.getByRole("button", { name: "Carry forward prior balance", exact: true }).click();
    await dialog.locator("[name=period]").selectOption(period.Target);
    await dialog.locator("[name=reason]").fill("Übungskonten");
    await button("Carry forward the confirmed prior balance").click();
    await page.locator("#carry").waitFor({ state: "detached" });
    return (await call("online?event=" + space, {})).entries.filter((r) => r.Kind === "opening" && r.Data.Date === period.Data.Date);
  };
  // An event's balance is carried again after its opening was unlinked and removed.
  const market = op("period", "Übungsmarkttage", { Date: day("11"), To: day("20") });
  await call("online?event=" + fair, { Ops: [market] });
  const [taken] = await carryInto(own, fair, market);
  await call("online?event=" + fair, { Ops: [{ ID: randomUUID(), Target: taken.ID, Kind: "opening", Base: taken.Revision, Data: { ...taken.Data, Fields: { unlinkClosing: "yes" }, Note: "Übungslösung" } }] });
  await call("events/entries", { Event: fair, Target: taken.ID, Revision: taken.Revision + 1, Action: "remove", Destination: "", Reason: "Übungsentfernung", Request: randomUUID() });
  const again = await carryInto(own, fair, market);
  assert.deepEqual(again.map((r) => [r.Data.Amount, r.Data.Fields.previous]), [[700, previous]]);
  assert.notEqual(again[0].ID, taken.ID);

  // A total carried before the cashbook kept accounts, whose closing was
  // replaced since, becomes the first account's carry; the others are added.
  const split = await year(fourth), cash = await ledgerOf(split);
  const on = (n) => split.Starts.slice(0, 8) + n;
  const early = op("period", "Übungsbeginn", { Date: on("01"), To: on("10") }), rest = op("period", "Übungsrest", { Date: on("11"), To: on("20") });
  const [start, end] = [op("opening", "Übungsbestand", { Date: on("01"), Amount: 4000 }), op("actual", "Übungsbestand", { Date: on("10"), Amount: 4000 })];
  const book2 = (...Ops) => call("online?event=" + cash, { Ops });
  await book2(early, rest, start, end);
  const whole = await call("manage", { Action: "period-close", Target: early.Target }, 200, at(cash));
  await book2(op("opening", "Übungsübertrag", { Date: on("11"), Amount: 4000, Fields: { previous: whole } }));
  await call("manage", { Action: "period-open", Target: early.Target, Reason: "Übungskonten" }, 200, at(cash));
  await call("manage", { Action: "accounts", Accounts: true }, 200, at(cash));
  await book2(op("account", "Übungskonto 1", { Date: on("01") }), op("account", "Übungskonto 2", { Date: on("01") }));
  // The shared accounts of the cashbook hold nothing.
  const parts = Object.fromEntries((await call("online?event=" + cash, {})).entries.filter((r) => ["account", "wallet"].includes(r.Kind))
    .map((r) => [r.ID, { "Übungskonto 1": 1500, "Übungskonto 2": 2500 }[r.Data.Label] || 0]));
  const [[one, held], ...others] = Object.entries(parts);
  for (const entry of [start, end])
    await book2({ ...entry, ID: randomUUID(), Base: 1, Data: { ...entry.Data, Account: one, Amount: held, Note: "Übungskonten" } },
      ...others.map(([id, Amount]) => op(entry.Kind, "Übungsbestand", { Date: entry.Data.Date, Account: id, Amount })));
  await call("manage", { Action: "period-close", Target: early.Target }, 200, at(cash));
  const carriedInto = async (period) => Object.fromEntries((await carryInto(split, cash, period)).map((r) => [r.Data.Account, r.Data.Amount]));
  assert.deepEqual(await carriedInto(rest), parts);
  // The account that holds all of a total takes it over as well: the amount
  // alone does not make the opening its own. The account the form named it for
  // at first gets one of its own.
  const [all, ...empty] = Object.keys(parts).sort(), last = op("period", "Übungsende", { Date: on("21"), To: on("25") });
  const collected = Object.fromEntries([[all, 4000], ...empty.map((id) => [id, 0])]);
  await book2(last, ...empty.filter((id) => parts[id]).map((id) => op("transfer", "Übungsumbuchung", { Date: on("12"), Amount: parts[id], Account: id, To: all })));
  await book2(...Object.entries(collected).map(([id, Amount]) => op("actual", "Übungsbestand", { Date: on("20"), Account: id, Amount })));
  const kept = await call("manage", { Action: "period-close", Target: rest.Target }, 200, at(cash));
  await call("manage", { Action: "accounts", Accounts: false }, 200, at(cash));
  await book2({ ...op("opening", "Übungsübertrag", { Date: on("21"), Amount: 4000, Fields: { previous: kept } }), Target: await countID("opening", last.Target, empty[0]) });
  await call("manage", { Action: "accounts", Accounts: true }, 200, at(cash));
  assert.deepEqual(await carriedInto(last), collected);
  // A total entered by hand is settled first, before any account is carried.
  const close = op("period", "Übungsschluss", { Date: on("26"), To: on("28") });
  await book2(close, ...Object.entries(collected).map(([id, Amount]) => op("actual", "Übungsbestand", { Date: on("25"), Account: id, Amount })));
  await call("manage", { Action: "period-close", Target: last.Target }, 200, at(cash));
  await call("manage", { Action: "accounts", Accounts: false }, 200, at(cash));
  await book2(op("opening", "Übungsbestand", { Date: on("26"), Amount: 4000 }));
  await call("manage", { Action: "accounts", Accounts: true }, 200, at(cash));
  await page.goto("about:blank");
  await page.goto(url + "/#Perioden/" + split.ID + "/" + cash);
  await page.getByRole("button", { name: "Carry forward prior balance", exact: true }).click();
  await dialog.locator("[name=period]").selectOption(close.Target);
  await button("Carry forward the confirmed prior balance").click();
  await dialog.getByText("Resolve the existing manual opening balance first.").waitFor();
  assert.equal((await call("online?event=" + cash, {})).entries.filter((r) => r.Kind === "opening" && r.Data.Date === on("26")).length, 1);

  // The sentence with several accounts stays one in German as well.
  await page.goto("about:blank");
  await page.goto(url + "/#Perioden/" + after.ID + "/" + to);
  await page.locator("#closing-records").waitFor();
  await page.evaluate(() => localStorage.setItem("bonfire-language", "de"));
  await page.reload();
  await page.locator("#closing-records").getByRole("row").filter({ hasText: "Anfangsbestand aus dem Vorjahr" })
    .getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const satz = (await dialog.getByText("Übungslade").innerText()).replace(/\s/g, " ");
  assert.match(satz, /^Der Abschluss des Vorjahres weist jetzt Übungs\S+ \S+ \d+,00 · Übungs\S+ \S+ \d+,00 aus\.$/);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS opening balances after the prior year: kept, taken over on request, named when they no longer match and unlinked on request");
