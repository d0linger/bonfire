import { appNamed, dat, described, esc, own } from "./workplace.js";
import { verbatim } from "./i18n.js";
import { amountInput, eur, types } from "./domain.js";

export function fireDirectory(catalog, spaces, years) {
  return (
    '<div class="page-head"><h1>Treasury accounts</h1><button type="button" data-master-edit="new">Create account</button></div>' +
    (catalog.accounts.length
      ? ""
      : '<p class="empty-state">No treasury accounts yet. Create one for each bank account and cash box of the brigade, with its opening balance in the fiscal year.</p>') +
    catalog.accounts
      .map(
        (a) =>
          '<section><div class="panel-head"><h2>' +
          own(a.Name) +
          '</h2><div class="actions"><button class="secondary" data-master-edit="' +
          esc(a.ID) +
          '">Edit</button>' +
          (a.Active
            ? '<button data-master-link="' +
              esc(a.ID) +
              '">Use in workspace</button>'
            : "Inactive") +
          "</div></div>" +
          (catalog.counts || [])
            .filter((c) => c.Account === a.ID)
            .map(
              (c) =>
                '<p class="account-balance">' +
                own(c.Year) +
                " · <span>Opening balance</span> " +
                esc(eur(c.Opening)) +
                (c.Actual == null ? "" : " · <span>Observed balance</span> " + esc(eur(c.Actual))) +
                "</p>",
            )
            .join("") +
          catalog.locals
            .filter((l) => l.Master === a.ID)
            .map(
              (l) =>
                "<p>" +
                own(
                  years.find(
                    (y) => y.ID === spaces.find((e) => e.ID === l.Event)?.Year,
                  )?.Name,
                ) +
                " · " +
                (spaces.some((e) => e.ID === l.Event && appNamed(e))
                  ? esc(l.Space)
                  : own(l.Space)) +
                " · " +
                own(l.Name) +
                "</p>",
            )
            .join("") +
          "</section>",
      )
      .join("")
  );
}
const hasValue = (n) => n !== null && n !== undefined;
// A workspace's total and its bookings without an account are named after the workspace. The name
// the application gave the general cashbook and the added words follow the interface language.
const parts = { total: "Total balance", unassigned: "Without account assignment" };
export const accountName = (b) =>
  parts[b.Part]
    ? (appNamed({ General: b.General, Name: b.Space })
        ? "<span>" + esc(b.Space) + "</span>"
        : own(b.Space)) +
      " · <span>" +
      parts[b.Part] +
      "</span>"
    : own(b.Name);
// An opening balance that differs from the prior year's confirmed closing balance, or was carried
// from one that has changed since, names that balance. It is replaced only on request.
export const priorBalances = (items) =>
  items.filter((b) => b.Shared && hasValue(b.PriorActual) && (b.OpeningStale || b.Opening !== b.PriorActual));
const priorNote = (b) => {
  const text = priorBalances([b]).length
    ? "Prior-year closing balance: " + eur(b.PriorActual)
    : b.OpeningStale
      ? "No confirmed prior-year closing balance at the moment."
      : "";
  return text ? '<small class="hint">' + esc(text) + "</small>" : "";
};
// An account is settled once every balance recorded within the year repeats the book balance of its
// day. The server names the first that does not; until it is corrected the difference stays open.
const differenceOf = (b) => (hasValue(b.Opening) && hasValue(b.Actual) && !b.Differing ? b.Actual - b.Soll : null);
const correctFirst = ({ Differing: { Kind, Label, Date } }) =>
  "Correct this recorded balance first; it differs from the book balance of its day: <span>" + described({ Kind, Data: { Label } }) + "</span> · " + esc(dat(Date));
const differingNote = (b) => (b.Differing ? '<small class="hint">' + correctFirst(b) + "</small>" : "");
// Documented accounts belong to a general cashbook kept in total mode and get their own table:
// the main table's total would count their money a second time next to the cashbook total. A year
// with several general cashbooks shows one table for each group the server compares together:
// cashbooks that share a documented account.
export function balanceTable(items, closed) {
  const cashbooks = new Map();
  for (const b of items.filter((b) => b.Documented))
    cashbooks.set(b.Cashbook, [...(cashbooks.get(b.Cashbook) || []), b]);
  return (
    reconciliationTable(
      items.filter((b) => !b.Documented),
      closed,
    ) +
    [...cashbooks]
      .map(([id, documented]) => {
        const ledgers = items.filter((b) => b.Ledger && b.Cashbook === id);
        return (
          (cashbooks.size > 1 && ledgers.length
            ? "<p><strong>" +
              ledgers.map(accountName).join(" + ") +
              "</strong></p>"
            : "") + documentedTable(documented, ledgers, closed)
        );
      })
      .join("") +
    (closed || !priorBalances(items).length
      ? ""
      : '<div class="actions"><button type="button" data-act="takePriorBalances">Take over prior-year balances</button></div>')
  );
}
// Which opening balances the prior year's closing balances replace. One entered by hand is left
// out unless it is ticked.
export function priorBalancesForm(items) {
  return (
    '<form id="prior-balances"><p>The selected accounts take their confirmed prior-year closing balance as their opening balance. One entered by hand stays as it is unless you select it.</p>' +
    '<div class="list"><table><thead><tr>' +
    ["Account", "Opening", "Prior-year closing balance"].map((t) => "<th>" + t + "</th>").join("") +
    "</tr></thead><tbody>" +
    priorBalances(items)
      .map(
        (b) =>
          '<tr><th scope="row"><label><input type="checkbox" name="take:' + esc(b.ID) + '" value="1"' +
          (b.OpeningStale || !hasValue(b.Opening) ? " checked" : "") +
          ">" + own(b.Name) + "</label></th><td>" + eur(b.Opening) + "</td><td>" + eur(b.PriorActual) + "</td></tr>",
      )
      .join("") +
    '</tbody></table></div><div class="actions"><button>Take over selected balances</button><button type="button" class="secondary" data-act="yearBalances">Back to account reconciliation</button></div></form>'
  );
}
function reconciliationTable(items, closed) {
  return (
    '<div class="list"><table><thead><tr>' +
    [
      "Account",
      "Opening",
      "Inflows",
      "Outflows",
      "Internal transfers",
      "Expected",
      "Actual",
      "Difference",
      "",
    ]
      .map((t) => "<th>" + t + "</th>")
      .join("") +
    "</tr></thead><tbody>" +
    items
      .map(
        (b) =>
          '<tr><th scope="row">' +
          accountName(b) + differingNote(b) +
          "</th>" +
          [
            b.Opening,
            b.Incoming,
            b.Outgoing,
            b.Transfers,
            hasValue(b.Opening) ? b.Soll : null,
            b.Actual,
            differenceOf(b),
          ]
            .map((n, i) => "<td>" + eur(n) + (i ? "" : priorNote(b)) + "</td>")
            .join("") +
          '<td><div class="entry-actions"><button data-balance-lines="' +
          esc(b.ID) +
          '">Transactions</button>' +
          (b.Shared && !closed
            ? '<button data-year-count="' +
              esc(b.ID) +
              '">Record balances</button>'
            : "") +
          "</div></td></tr>",
      )
      .join("") +
    "</tbody><tfoot><tr><th>Total</th>" +
    [
      "Opening",
      "Incoming",
      "Outgoing",
      "Transfers",
      "Soll",
      "Actual",
      "Difference",
    ]
      .map((key) => {
        const values = items.map((b) =>
          key === "Difference"
            ? differenceOf(b)
            : key === "Soll" && b.Opening == null
              ? null
              : b[key],
        );
        return (
          "<td>" +
          eur(
            values.length && values.every(hasValue)
              ? values.reduce((a, b) => a + b, 0)
              : null,
          ) +
          "</td>"
        );
      })
      .join("") +
    "<td></td></tr></tfoot></table></div>"
  );
}
// The cashbook books without accounts, so these accounts have no expected balance. The status
// follows the closing rule on the server: once balances are recorded, every account needs both,
// and together they must give the cashbook's opening and observed balance plus what workspaces
// with account assignment hold on these accounts. While one of them has a
// balance to correct first, whether they add up stays open.
function documentedTable(items, ledgers, closed) {
  const all = (key) =>
    items.every((b) => hasValue(b[key]))
      ? items.reduce((n, b) => n + b[key], 0)
      : null;
  const cashbook = (key) =>
    ledgers.length && ledgers.every((b) => hasValue(b[key]))
      ? ledgers.reduce((n, b) => n + b[key], 0)
      : null;
  const minus = (a, b) => (hasValue(a) && hasValue(b) ? a - b : null);
  const elsewhere = (key) => items.reduce((n, b) => n + (b[key] || 0), 0);
  const plus = (a, b) => (hasValue(a) ? a + b : null);
  const opening = all("Opening"),
    actual = all("Actual"),
    cashOpening = cashbook("Opening"),
    cashActual = cashbook("Actual"),
    otherOpening = elsewhere("OpeningElsewhere"),
    otherActual = elsewhere("ActualElsewhere"),
    expectedOpening = plus(cashOpening, otherOpening),
    expectedActual = plus(cashActual, otherActual);
  const recorded = items.some(
    (b) => hasValue(b.Opening) || hasValue(b.Actual),
  );
  const differing = [...items, ...ledgers].find((b) => b.Differing);
  const status = differing
    ? correctFirst(differing)
    : !recorded
      ? "No account balances recorded yet. The fiscal year closes on the cashbook total."
      : !hasValue(opening) || !hasValue(actual)
        ? "Record the opening and observed balance of every documented account."
        : opening === expectedOpening && actual === expectedActual
          ? "The documented account balances add up to the cashbook's opening and observed balance."
          : "The documented account balances do not add up to the cashbook's opening and observed balance.";
  const cells = (values) =>
    values
      .map((n) => "<td>" + (n === undefined ? "" : eur(n)) + "</td>")
      .join("");
  // Bookings of workspaces with account assignment stay visible, also in a closed year.
  const actions = (b) => {
    const buttons =
      (b.Lines?.length
        ? '<button data-balance-lines="' + esc(b.ID) + '">Transactions</button>'
        : "") +
      (closed
        ? ""
        : '<button data-year-count="' +
          esc(b.ID) +
          '">Record balances</button>');
    return buttons ? '<div class="entry-actions">' + buttons + "</div>" : "";
  };
  return (
    "<h3>Documented account balances</h3>" +
    "<p>The general cashbook is kept without account assignment. Record here how its money is held at the start and end of the fiscal year.</p>" +
    '<div class="list"><table><thead><tr>' +
    ["Account", "Opening", "Actual", "Change over the year", ""]
      .map((t) => "<th>" + t + "</th>")
      .join("") +
    "</tr></thead><tbody>" +
    items
      .map(
        (b) =>
          '<tr><th scope="row">' +
          own(b.Name) + differingNote(b) +
          "</th>" +
          "<td>" +
          eur(b.Opening) +
          priorNote(b) +
          "</td>" +
          cells([b.Actual, minus(b.Actual, b.Opening)]) +
          "<td>" +
          actions(b) +
          "</td></tr>",
      )
      .join("") +
    "</tbody><tfoot><tr><th>Total</th>" +
    cells([opening, actual, minus(actual, opening)]) +
    "<td></td></tr><tr><th>General cashbook</th>" +
    cells([cashOpening, cashActual, minus(cashActual, cashOpening)]) +
    "<td></td></tr>" +
    (otherOpening || otherActual
      ? "<tr><th>Other workspaces</th>" +
        cells([otherOpening, otherActual, otherActual - otherOpening]) +
        "<td></td></tr>"
      : "") +
    "<tr><th>Difference</th>" +
    cells([
      differing ? null : minus(opening, expectedOpening),
      differing ? null : minus(actual, expectedActual),
      undefined,
    ]) +
    "<td></td></tr></tfoot></table></div><p>" +
    status +
    "</p>" +
    (closed || items.length < 2
      ? ""
      : '<div class="actions"><button type="button" data-act="recordAllBalances">Record all balances</button></div>')
  );
}
// Every documented account in one form: its opening and observed balance side
// by side, saved together.
export function allBalancesForm(items) {
  const value = (n) => (n == null ? "" : amountInput(n));
  return (
    '<form id="fire-counts"><div class="list card-list"><table><thead><tr><th>Account</th><th>Opening balance in EUR</th><th>Observed balance in EUR</th></tr></thead><tbody>' +
    items
      .filter((b) => b.Documented)
      .map(
        (b) =>
          '<tr data-account="' + esc(b.ID) + '" data-revision="' + esc(b.Revision) + '"><th scope="row">' + own(b.Name) + "</th>" +
          '<td data-label="Opening balance in EUR"><input name="opening:' + esc(b.ID) + '" data-amount inputmode="decimal" aria-label="' + esc("Opening balance in EUR · " + verbatim(b.Name)) + '" value="' + value(b.Opening) + '"></td>' +
          '<td data-label="Observed balance in EUR"><input name="actual:' + esc(b.ID) + '" data-amount inputmode="decimal" aria-label="' + esc("Observed balance in EUR · " + verbatim(b.Name)) + '" value="' + value(b.Actual) + '"></td></tr>',
      )
      .join("") +
    '</tbody></table></div><div class="actions"><button>Save balances</button><button type="button" class="secondary" data-act="yearBalances">Back to account reconciliation</button></div></form>'
  );
}
// spaces tells which workspace is the general cashbook, the one name the application chose.
export function balanceLines(b, spaces = []) {
  const general = new Set(spaces.filter(appNamed).map((e) => e.ID));
  return (
    '<div class="list"><table><thead><tr><th>Date</th><th>Workspace</th><th>Transaction</th><th>Description</th><th>Amount</th></tr></thead><tbody>' +
    (b.Lines || [])
      .map(
        (l) =>
          "<tr>" +
          [l.Date, general.has(l.Event) ? l.Space : verbatim(l.Space), types[l.Kind], verbatim(l.Label), eur(l.Amount)]
            .map((v) => "<td>" + esc(v) + "</td>")
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
