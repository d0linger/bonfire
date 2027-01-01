// The bookings as the rows of a club's annual report: number, date, whom the
// invoice or payment is with, subject, expenses and income. The reports, the
// Excel files and the copied rows all take them from here.
import { partnerNames } from "./booking-filters.js";
import { documentDate } from "./document-text.js";
import { decimal, guarded } from "./exchange.js";

// Money in and out of the cashbook, as the closing counts it: deposits and
// their returns too, so the totals lead from the opening to the book balance.
const incoming = new Set(["income", "donation", "payment", "presale", "card", "deposit"]);
const outgoing = new Set(["expense", "fee", "reimbursement", "refund", "deposit-return"]);
export const reportable = ({ Kind, Data }) =>
  (incoming.has(Kind) || outgoing.has(Kind)) && Data.Amount != null && !!Data.Date && !Data.Retired;
// What an entry adds to the book balance, less than nothing where it takes from it.
export const flowOf = (row) => (reportable(row) ? row.Data.Amount * (incoming.has(row.Kind) ? 1 : -1) : 0);

// chosen: the bookings to list, in any order; others among them are left out.
// numberOf: the journal number of each entry. all: every entry of the
// workspace, for the partners. wording: an entry's description.
export function reportLines(chosen, { numberOf, all, wording }) {
  const partner = partnerNames(all);
  return chosen
    .filter(reportable)
    .map((r) => ({
      id: r.ID,
      number: numberOf.get(r.ID),
      date: r.Data.Date,
      partner: partner(r),
      text: wording(r),
      category: r.Data.Category || "",
      out: outgoing.has(r.Kind) ? r.Data.Amount : null,
      in: incoming.has(r.Kind) ? r.Data.Amount : null,
    }))
    .sort((a, b) => a.number - b.number);
}
export const sumOf = (lines, side) => lines.reduce((n, line) => n + (line[side] ?? 0), 0);

// The rows as text to paste into a spreadsheet, each booking a line and each
// column behind a tab. Dates and amounts are written the German way, as the
// readable cashbook export has them, whatever the interface's language.
export function copiedRows(lines) {
  const text = (value) => {
    const flat = guarded(String(value).replace(/\s+/g, " ").trim());
    // A quotation mark at the start would open a quoted cell.
    return flat.startsWith('"') ? '"' + flat.replaceAll('"', '""') + '"' : flat;
  };
  const amount = (cents) => (cents == null ? "" : decimal(cents));
  return lines
    .map((line) => [line.number, documentDate(line.date, "de"), text(line.partner), text(line.text), amount(line.out), amount(line.in)].join("\t"))
    .join("\r\n");
}
