import { cashAuditSection } from "./cash-audit.js";
import { closure } from "./context.js";
import { attachmentAvailable } from "./evidence.js";
import { eur, openBills, types } from "./domain.js";
import { verbatim } from "./i18n.js";
import { dat, esc, icon, keepsBooks, named, openingState, route, own } from "./workplace.js";

const amount = (cents, missing = "Pending") =>
  cents == null ? '<span class="unknown">' + missing + "</span>" : esc(eur(cents));
// Unknown and a confirmed zero must not look alike: only a recorded difference of zero is "Balanced".
function difference(cents) {
  if (cents == null) return amount(null);
  if (cents === 0) return esc(eur(0)) + ' <span class="st ok">' + icon("Check") + "Balanced</span>";
  return '<span class="negative">' + esc(eur(cents)) + '</span> <span class="st warn">' +
    icon("TriangleAlert") + (cents < 0 ? "Shortfall" : "Surplus") + "</span>";
}
function reconciliation(balance) {
  // The heading is markup: interface wording, or an account name marked as the user's.
  const line = (heading, book, actual, diff, tag = "td") =>
    "<tr><th scope=\"row\">" + heading + "</th><" + tag + ' class="num" data-label="Book balance">' + amount(book) + "</" + tag + "><" + tag +
    ' class="num" data-label="Actual balance">' + amount(actual, "Not recorded") + "</" + tag + "><" + tag +
    ' class="num" data-label="Difference">' + difference(diff) + "</" + tag + "></tr>";
  const lines = balance.account_lines || [];
  return '<div class="recon"><table><thead><tr><th scope="col">' + (lines.length ? "Account" : "Scope") +
    '</th><th scope="col" class="num">Book balance</th><th scope="col" class="num">Actual balance</th><th scope="col" class="num">Difference</th></tr></thead><tbody>' +
    lines.map(a => line(a.account_id ? own(a.label) : esc(a.label), a.theoretical_cents, a.actual_cents, a.difference_cents)).join("") +
    (lines.length ? "</tbody><tfoot>" : "") +
    line(lines.length ? "Total" : "All balances", balance.book_balance_cents, balance.actual_closing_cents, balance.difference_cents) +
    (lines.length ? "</tfoot>" : "</tbody>") + "</table></div>";
}

// Summarizes the server checks once they have arrived. A balanced total never hides open checks.
export function closingVerdict(issues, balance) {
  const balances = balance.difference_cents == null
    ? "The actual balance is not fully recorded, so there is no difference yet."
    : balance.difference_cents === 0
      ? "Book balance and actual balance agree."
      : "Book balance and actual balance differ by " + eur(balance.difference_cents) + ".";
  return icon(issues.length ? "TriangleAlert" : "CircleCheck") + "<div><strong>" +
    (issues.length
      ? "Closing is not possible yet: " + issues.length + (issues.length === 1 ? " blocking check" : " blocking checks")
      : "No blocking checks") +
    "</strong><p>" + esc(balances) + (issues.length ? " <span>A balanced total does not replace the other checks.</span>" : "") + "</p></div>";
}

// Incoming invoices still unpaid do not stop a closing, but afterwards the
// workspace that holds them takes no payment any more: the checklist names
// them, and each dialog that closes says how many there are.
const unpaidTotal = (bills) => bills.length + " · " + eur(bills.reduce((n, b) => n + b.open, 0));
const unpaidLater = "They do not stop the closing. Afterwards, record a payment as a new expense in the cashbook that is open then.";
export function unpaidBillsNote(entries) {
  const bills = openBills(entries);
  return bills.length
    ? '<p class="unpaid-bills"><strong>' + esc("Incoming invoices to pay: " + unpaidTotal(bills)) + "</strong><br>" + unpaidLater + "</p>"
    : "";
}
function unpaidBillsList(entries, closed) {
  const bills = openBills(entries);
  if (!bills.length) return "<p>None recorded in this workspace.</p>";
  return (closed ? "" : "<p>" + unpaidLater + "</p>") + "<ul>" + bills.map(({ bill, open }) =>
    "<li>" + own(bill.Data.Label) + " · " + esc((bill.Data.Fields?.due ? "Due " + dat(bill.Data.Fields.due) : "No due date") + " · open " + eur(open)) + "</li>").join("") + "</ul>";
}

export function closingChecklist(s, entries, year, selected, writable, keepsBooks) {
  const e = s.event;
  const report = closure(entries, e.Accounts, s.closed, entries, undefined, !e.General)["report.closing"];
  // Two opening balances for one account leave the book balance open, as the cashbook shows it.
  const balance = openingState(e, entries).duplicate
    ? {
        ...report,
        book_balance_cents: null,
        account_lines: report.account_lines?.map((a) => ({ ...a, theoretical_cents: null, difference_cents: null })) ?? null,
      }
    : report;
  const questions = entries.filter(r => r.Kind === "source-question" && r.Data.Status !== "Resolved");
  const files = entries.filter(r => ["attachment", "original"].includes(r.Kind));
  const missing = files.filter(r => r.Kind === "attachment" ? !attachmentAvailable(r.Data) || r.Data.uploadPending : !r.Data.PDF || !r.Data.DOCX);
  // The workspace and the fiscal year carry names the user chose.
  const scope = [named(e), own(year), esc(dat(e.Starts) + " – " + dat(e.Ends))].filter(Boolean).join(" · ");
  const periods = entries.filter(r => r.Kind === "period");
  return '<section aria-labelledby="closing-title"><h2 id="closing-title" tabindex="-1">Closing checklist</h2><p>' + scope +
    ' · ' + (e.Accounts ? "Per-account reconciliation" : "Combined reconciliation") + '</p>' +
    '<div class="verdict" id="closing-verdict" hidden></div>' +
    '<h3>Book balance, actual balance and difference</h3>' + reconciliation(balance) +
    '<h3>Blocking checks</h3><div id="closing-checks" role="status">Checking current records…</div>' +
    '<h3>Registered evidence</h3><p>' + (files.length ? (files.length - missing.length) + " of " + files.length + " registered documents have all files." : "No documents registered.") +
    '</p><h3>Open source questions</h3>' + (questions.length ? '<ul>' + questions.map(r => '<li>' + own(r.Data.Label) + ' · ' +
      own(r.Data.Reference) + (writable ? ' <button type="button" class="secondary" data-edit="' + esc(r.ID) + '">Review question</button>' : '') + '</li>').join("") + '</ul>' : '<p>None recorded in this workspace.</p>') +
    (writable ? '<button type="button" class="secondary" data-act="sourceQuestion">Record source question</button>' : '') +
    '<h3>Incoming invoices to pay</h3>' + unpaidBillsList(entries, s.closed) +
    cashAuditSection(s, entries, keepsBooks) +
    (keepsBooks ? '<h3>Review package</h3><p>' + scope + '</p><label>Export period<select name="reportPeriod"><option value="">Entire workspace</option>' +
      periods.map(r => '<option value="' + esc(r.ID) + '"' + (selected === r.ID ? ' selected' : '') + '>' + esc(verbatim(r.Data.Label)) + ' · ' + dat(r.Data.Date) + ' – ' + dat(r.Data.To) + '</option>').join("") +
      '</select></label><div class="actions"><button type="button" class="secondary" data-act="evidence">Download review package</button></div>' : '') + '</section>';
}

// The server's messages when the observed balance no longer covers the postings:
// they follow it, or they changed the balance since it was confirmed.
export const afterObserved = [
  "Confirm the observed balance again after the final posting.",
  "The balance differs or an account assignment is missing.",
];
// The server's message for an observed balance recorded before the order of
// postings was traced; it is confirmed again like one that misses postings.
const untraced = "Reconfirm the observed balance before closing.";

export function closingIssues(issues, event, spaces, role, late = [], writable = false) {
  if (!issues.length) return "<p>" + (event.General && event.Year && !keepsBooks(role) ? "Workspace checks passed. An account with write access checks the full fiscal year before closing." : "Current closing checks passed.") + "</p>";
  const destinations = {
    documents: ["Dokumente", "Open documents"], wallets: ["Geldtaschen", "Open wallets"],
    payments: [event.General ? "Journal" : "Zahlungen", "Review payments"],
    discrepancies: ["Prüfprotokoll", "Review discrepancies"], events: ["Veranstaltungsliste", "Review events"],
  };
  return '<ul>' + issues.map(issue => {
    let link = "";
    if (destinations[issue.Area]) link = route(...destinations[issue.Area]);
    if (issue.Area === "balances") link = '<a href="#closing-records">Review balance entries</a>';
    if (issue.Area === "annual-accounts") link = '<button type="button" class="secondary" data-act="yearBalances">Review accounts</button>';
    if (issue.Area === "events") {
      const open = spaces.filter(e => e.Year === event.Year && !e.General && !e.Closed);
      if (open.length) link = open.map(e => '<button type="button" class="secondary" data-space="' + esc(e.ID) + '">' + own(e.Name) + '</button>').join("");
    }
    // Name each posting the observed balance does not cover, such as a card
    // fee booked days after the event, and offer to confirm the balance again.
    let detail = "";
    if (afterObserved.includes(issue.Message) && late.length) {
      detail = '<div class="late-detail"><p>Postings after the observed balance:</p><ul class="late-postings">' + late.map(({ row }) =>
        '<li>' + esc(dat(row.Data.Date)) + ' · ' + esc(types[row.Kind] || row.Kind) + ' · ' + own(row.Data.Label) + ' · ' + esc(eur(row.Data.Amount)) + '</li>').join("") + '</ul></div>';
      if (writable) link = '<button type="button" class="secondary" data-act="reconfirmActual">Confirm the observed balance again</button>' + link;
    }
    if (issue.Message === untraced && writable)
      link = '<button type="button" class="secondary" data-act="reconfirmActual">Confirm the observed balance again</button>' + link;
    return '<li tabindex="-1" data-closing-issue="' + esc(issue.Message) + '">' + esc(issue.Message) + '<div class="actions">' + link + '</div>' + detail + '</li>';
  }).join("") + '</ul>';
}
