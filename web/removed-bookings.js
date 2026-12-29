// Deleted bookings. One is deleted together with its receipts, can be brought
// back for a moment, and is entered again later from the list drawn here.
import { decisionControl } from "./admin-audit.js";
import { partnerNames } from "./booking-filters.js";
import { today } from "./domain.js";
import { verbatim } from "./i18n.js";
import { dat, described, esc, flowAmount, own } from "./workplace.js";

/** What deleting a booking is called, and what becomes of its receipts, by their number. */
export const deletion = (receipts) => ({
  act: !receipts ? "Delete booking" : receipts === 1 ? "Delete booking and receipt" : "Delete booking and receipts",
  kept: !receipts ? "" : receipts === 1 ? "The receipt is kept with the deleted booking." : "The receipts are kept with the deleted booking.",
});

// list: as the server names them, the latest first; Decision, with which an
// administrator opens the reason, is there for administrators alone.
// rows: the entries of the workspace, for whom each booking was with.
export function removedList(list, rows) {
  const partner = partnerNames(rows);
  return '<ul class="removed-list">' + list.map((r) =>
    '<li><p class="removed-booking"><strong>' + described(r) + "</strong> <strong>" + esc(flowAmount(r)) + "</strong></p>" +
    '<p class="muted">' + [esc(dat(r.Data.Date)), own(partner(r)), r.Receipts ? "<span>With a document</span>" : ""].filter(Boolean).join(" · ") + "</p>" +
    '<p class="muted">' + esc("Deleted on " + dat(today(new Date(r.At))) + " by " + verbatim(r.By)) + "</p>" +
    '<div class="actions"><button type="button" class="secondary" data-return-booking="' + esc(r.ID) + '">Enter again</button>' +
    decisionControl(r.Decision, "reason") + "</div></li>").join("") + "</ul>";
}
