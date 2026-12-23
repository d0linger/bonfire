import assert from "node:assert/strict";
import test from "node:test";
import { accountName, balanceTable, priorBalancesForm } from "../web/fire-accounts.js";
import { eur } from "../web/domain.js";

// A general cashbook kept in total mode: one total row and two accounts that only document how
// the money is held. Synthetic amounts in cents.
const ledger = { ID: "ledger", Cashbook: "ledger", Name: "General cashbook · Gesamt", Ledger: true, Opening: 10000, Actual: 10300, Incoming: 300, Outgoing: 0, Transfers: 0, Soll: 10300 };
const account = (ID, Opening, Actual, Cashbook = "ledger") => ({ ID, Name: ID, Shared: true, Documented: true, Cashbook, Opening, Actual, Incoming: 0, Outgoing: 0, Transfers: 0, Soll: Opening ?? 0 });

test("documented accounts get their own table and stay out of the main total", () => {
  const html = balanceTable([ledger, account("Savings", 6000, 6100), account("Till", 4000, 4200)], false);
  const [top, below] = html.split("<h3>Documented account balances</h3>");
  assert.ok(below, "The documented table is missing.");
  assert.ok(!top.includes("Savings") && !top.includes("Till"), "A documented account appears in the main table.");
  assert.ok(top.includes("<tfoot><tr><th>Total</th><td>" + eur(10000) + "</td>"), "The main total counts documented money.");
  assert.ok(below.includes('data-year-count="Savings"') && below.includes('data-year-count="Till"'));
  assert.ok(below.includes("<tr><th>Total</th><td>" + eur(10000) + "</td><td>" + eur(10300) + "</td><td>" + eur(300) + "</td>"));
  assert.ok(below.includes("<tr><th>Difference</th><td>" + eur(0) + "</td><td>" + eur(0) + "</td><td></td>"));
  assert.ok(below.includes("The documented account balances add up to the cashbook's opening and observed balance."));
  assert.ok(!balanceTable([ledger, account("Savings", 6000, 6100)], true).includes("data-year-count"), "A closed year offers to record balances.");
  assert.ok(!balanceTable([ledger], false).includes("Documented account balances"), "A cashbook without accounts shows an empty documented table.");
});

test("a balance within the year that differs from the book leaves the difference open", () => {
  const cells = (html) => [...html.matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1]);
  const first = "Correct this recorded balance first; it differs from the book balance of its day: ";
  const balance = (Label) => ({ Differing: { Kind: "actual", Label, Date: "2042-03-31" } });
  const settled = balanceTable([ledger], false), open = balanceTable([{ ...ledger, ...balance("Q1 <b>") }], false);
  // The user's label stays as recorded, one the application wrote is translated.
  assert.ok(open.includes(first + '<span><span translate="no">Q1 &lt;b&gt;</span></span> · 31/03/2042'));
  assert.ok(balanceTable([{ ...ledger, ...balance("Observed balance after the handover") }], false).includes(first + "<span>Observed balance after the handover</span> · 31/03/2042"));
  assert.ok(!settled.includes("Correct this recorded balance first"));
  // The amounts stay; the difference is open in the row and in the total.
  assert.deepEqual(cells(open), cells(settled).map((text, i) => ([6, 14].includes(i) ? eur(null) : text)));
  assert.deepEqual([6, 14].map((i) => cells(settled)[i]), [eur(0), eur(0)]);
  // An account that only documents the cashbook's money names it as well.
  // Until it is corrected, whether the accounts add up stays open.
  const documented = (differing, held = {}) => balanceTable([{ ...ledger, ...held }, { ...account("Savings", 10000, 10300), ...differing }], false).split("<h3>Documented account balances</h3>")[1];
  const difference = (value) => "<tr><th>Difference</th><td>" + eur(value) + "</td><td>" + eur(value) + "</td>";
  assert.ok(documented({}).includes(difference(0)) && documented({}).includes("The documented account balances add up"));
  for (const below of [documented(balance("Q2")), documented({}, balance("Q2"))]) {
    assert.ok(below.includes(first + '<span><span translate="no">Q2</span></span> · 31/03/2042'));
    assert.ok(below.includes(difference(null)) && !below.includes("The documented account balances add up"));
  }
});

test("the documented status follows the closing rule", () => {
  const status = (...accounts) => balanceTable([ledger, ...accounts], false);
  assert.ok(status(account("Savings", null, null), account("Till", null, null)).includes("No account balances recorded yet."));
  assert.ok(status(account("Savings", 6000, 6100), account("Till", 4000, null)).includes("Record the opening and observed balance of every documented account."));
  assert.ok(status(account("Savings", 6000, 6100), account("Till", 4000, 4100)).includes("The documented account balances do not add up"));
});

test("each general cashbook is compared with its own documented accounts", () => {
  const other = { ...ledger, ID: "other", Cashbook: "other", Name: "Second cashbook · Gesamt", Opening: 20000, Actual: 20000 };
  const html = balanceTable([ledger, other, account("Savings", 10000, 10300), account("Safe", 20000, 20000, "other")], false);
  const tables = html.split("<h3>Documented account balances</h3>").slice(1);
  assert.equal(tables.length, 2);
  assert.ok(tables.every((t) => t.includes("The documented account balances add up")), "A cashbook's total was mixed with another one's.");
});

test("cashbooks that share a documented account are compared together", () => {
  const other = { ...ledger, ID: "other", Cashbook: "ledger", Name: "Second cashbook · Gesamt", Opening: 20000, Actual: 20000 };
  const html = balanceTable([ledger, other, account("Savings", 30000, 30300)], false);
  assert.equal(html.split("<h3>Documented account balances</h3>").length, 2);
  assert.ok(html.includes("The documented account balances add up"));
});

test("a workspace with account assignment adds its share of a documented account", () => {
  const shared = { ...account("Savings", 6500, 6800), OpeningElsewhere: 500, ActualElsewhere: 700, Incoming: 200, Lines: [{ Date: "2893-03-14", Kind: "income", Amount: 200 }] };
  const html = balanceTable([ledger, shared, account("Till", 4000, 4200)], false);
  assert.ok(html.includes("<tr><th>Other workspaces</th><td>" + eur(500) + "</td><td>" + eur(700) + "</td><td>" + eur(200) + "</td>"), "The other workspaces' share is missing.");
  assert.ok(html.includes("<tr><th>Difference</th><td>" + eur(0) + "</td><td>" + eur(0) + "</td><td></td>"));
  assert.ok(html.includes("The documented account balances add up"));
  assert.ok(!balanceTable([ledger, { ...shared, OpeningElsewhere: 0, ActualElsewhere: 0 }, account("Till", 4000, 4200)], false).includes("The documented account balances add up"), "The share counted without a workspace holding it.");
  assert.ok(!balanceTable([ledger, account("Savings", 6000, 6100), account("Till", 4000, 4200)], false).includes("Other workspaces"), "An empty other-workspaces row is shown.");
});

test("a workspace's total follows the interface language, a name its users gave stays as written", () => {
  const app = { Name: "General cashbook · Gesamt", Space: "General cashbook", General: true, Part: "total" };
  assert.equal(accountName(app), "<span>General cashbook</span> · <span>Total balance</span>");
  assert.equal(
    accountName({ ...app, Name: "Allgemeines Kassenbuch · Gesamt", Space: "Allgemeines Kassenbuch" }),
    '<span translate="no">Allgemeines Kassenbuch</span> · <span>Total balance</span>',
  );
  assert.equal(
    accountName({ Name: "Fest · ohne Kontozuordnung", Space: "Fest", General: false, Part: "unassigned" }),
    '<span translate="no">Fest</span> · <span>Without account assignment</span>',
  );
  assert.equal(accountName({ Name: "Savings", Space: "", Part: "" }), '<span translate="no">Savings</span>');
  assert.ok(
    balanceTable([{ ...ledger, ...app }, account("Savings", 6000, 6100)], false).includes('<th scope="row"><span>General cashbook</span> · <span>Total balance</span></th>'),
    "The cashbook's total row is not named in the interface language.",
  );
});

test("a documented account with bookings keeps its transactions, also in a closed year", () => {
  const shared = { ...account("Savings", 6500, 6800), OpeningElsewhere: 500, ActualElsewhere: 700, Lines: [{ Date: "2893-03-14", Kind: "income", Amount: 200 }] };
  for (const closed of [false, true]) {
    const html = balanceTable([ledger, shared, account("Till", 4000, 4200)], closed);
    assert.ok(html.includes('data-balance-lines="Savings"'), "The transactions of a documented account are missing.");
    assert.ok(!html.includes('data-balance-lines="Till"'), "An account without bookings offers its transactions.");
  }
  assert.ok(!balanceTable([ledger, account("Till", 4000, 4200)], true).includes("entry-actions\"></div>"), "A closed year shows an empty action cell.");
});

test("an opening balance that no longer matches the prior year is named and replaced on request only", () => {
  const matching = { ...account("Savings", 6000, 6100), PriorActual: 6000 },
    changed = { ...account("Till", 4000, 4200), PriorActual: 4500, OpeningStale: true },
    byHand = { ...account("Safe", 100, 100), PriorActual: 200 },
    missing = { ...account("Bank", null, null), PriorActual: 700 },
    reopened = { ...account("Depot", 300, 300), OpeningStale: true };
  const note = (...items) => balanceTable([ledger, ...items], false);
  assert.ok(!/Prior-year closing balance|takePriorBalances/.test(note(matching)), "A matching opening balance is questioned.");
  assert.ok(note(changed).includes("<td>" + eur(4000) + '<small class="hint">Prior-year closing balance: ' + eur(4500) + "</small></td>"));
  assert.ok(note(changed).includes('data-act="takePriorBalances"'));
  assert.ok(!balanceTable([ledger, changed], true).includes("takePriorBalances"), "A closed year offers to replace balances.");
  assert.ok(note(reopened).includes("No confirmed prior-year closing balance at the moment."));
  assert.ok(!note(reopened).includes("takePriorBalances"), "A balance is offered although the prior year is open.");
  const form = priorBalancesForm([ledger, matching, changed, byHand, missing, reopened]);
  const offered = [...form.matchAll(/name="take:(\w+)"[^>]*?( checked)?>/g)].map(([, id, checked]) => [id, !!checked]);
  assert.deepEqual(offered, [["Till", true], ["Safe", false], ["Bank", true]], "An opening balance entered by hand is replaced without being ticked.");
  const assigned = { ...changed, Documented: false };
  assert.ok(balanceTable([assigned], false).includes("Prior-year closing balance: " + eur(4500)), "An account with assignment does not name the changed balance.");
});
