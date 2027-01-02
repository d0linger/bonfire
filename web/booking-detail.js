import { byName, eur, financialLabel, summary, types } from "./domain.js";
import { fileAvailable } from "./evidence.js";
import { groupedIBAN } from "./iban.js";
import { dat, described, describedText, esc, flowAmount, own } from "./workplace.js";

export const isImportedBooking = (r) => r?.ID.startsWith("import:") && ["income", "expense"].includes(r.Kind);

const pair = (title, value) => "<dt>" + esc(title) + "</dt><dd>" + esc(value || "Not assigned") + "</dd>";
// A fact whose value is the user's own wording rather than interface text.
const fact = (title, markup) => "<dt>" + esc(title) + "</dt><dd>" + (markup || "Not assigned") + "</dd>";
const said = (title, value) => fact(title, own(value));
// A detail that is shown only when the booking has it.
const given = (title, value) => (value ? said(title, value) : "");

export function sourceDetails(row, entries) {
  if (!isImportedBooking(row)) return "";
  const v = row.Data, fields = v.Fields || {};
  const source = entries.find(r => r.Kind === "import-source" && r.ID === v.Reference);
  const position = row.ID.split(":").at(-1);
  const workbook = /^(\d+)-[A-Z]+(\d+)$/.exec(position);
  const locator = workbook ? "Sheet " + (Number(workbook[1]) + 1) + " · row " + workbook[2] : "Row " + position;
  // What the source file says is the user's wording. The date source is a remark the import writes.
  const note = v.ImportNote ?? (row.Revision === 1 ? v.Note : null);
  return '<section class="booking-source"><h3>Import evidence</h3><dl class="booking-facts">' +
    pair("Journal position", locator) + fact("Sheet / cell", [fields.sheet, fields.cell].filter(Boolean).map(own).join(" · ")) +
    (source?.Data.Filename ? said("Source file", source.Data.Filename) : "") +
    (fields.original ? said("Original value", fields.original) : "") +
    (fields.sourceColumn ? said("Source column", fields.sourceColumn) : "") +
    (fields.dateOrigin ? pair("Date source", fields.dateOrigin) : "") +
    (note == null ? pair("Original import note", "Original note unavailable") : said("Original import note", note)) +
    "</dl></section>";
}

// What a booking is and its amount, as its details begin.
export const bookingHead = (row) =>
  "<p><strong>" + described(row) + '</strong></p><p class="booking-amount">' + esc(flowAmount(row)) + "<small>" +
  esc([types[row.Kind], row.Data.Method && financialLabel(row.Data.Method)].filter(Boolean).join(" · ")) + "</small></p>";

// What else the booking has: the type, the amount and the payment method stand
// above it, and what it has not is left out.
// assigned: the event a booking of the general cashbook is assigned to.
// partner: whom it is with, with the number of entries and the page of the list.
// history: whether its changes are told below, with the reason of each.
// stated: what stands in for its receipt, where that is not shown beside it.
export function bookingFacts(row, entries, { assigned, number, partner, history = false, stated } = {}) {
  const v = row.Data, lookup = new Map(entries.map(item => [item.ID, item]));
  const contact = lookup.get(v.Contact), linked = lookup.get(v.Reference);
  const effect = summary([row]);
  const claimPaid = entries.filter((r) => r.Kind === "payment" && r.Data.Reference === row.ID).reduce((n, r) => n + (r.Data.Amount || 0), 0);
  const allocations = Object.entries(v.Allocations || {}).map(([id, n]) =>
    (lookup.get(id)?.Data.Label ? describedText(lookup.get(id)) : "Linked entry") + " · " + eur(n));
  return '<dl class="booking-facts">' +
    pair("Date", dat(v.Date)) + (number ? pair("Journal number", String(number)) : "") +
    // A claim is not money received: what was paid on it and what is still
    // open say more than its effect on the totals. Other bookings name their
    // effect only where it is not simply their amount.
    (row.Kind === "sponsorship"
      ? pair("Paid", eur(claimPaid)) + pair("Open", eur(Math.max(0, (v.Amount || 0) - claimPaid)))
      : effect.ear === effect.result && Math.abs(effect.ear) === (v.Amount || 0)
        ? ""
        : pair("Net receipts less payments", eur(effect.ear)) + pair("Effect on result", eur(effect.result))) +
    given("Category", v.Category) +
    given("Account / source", lookup.get(v.Account)?.Data.Label || v.Account) +
    (v.To ? said("Destination", lookup.get(v.To)?.Data.Label || v.To) : "") +
    (partner?.name
      ? fact(v.Contact ? "Contact" : "Business partner", own(partner.name) + (partner.count > 1
          ? ' <button type="button" class="text-button" data-page="' + esc(partner.page) + '" data-filters="' + esc(JSON.stringify({ partner: partner.key })) + '">Show all ' + partner.count + " entries</button>"
          : ""))
      : contact?.Kind === "contact" ? said("Contact", contact.Data.Label) : v.Contact ? pair("Contact", "Linked contact") : "") +
    given("IBAN", groupedIBAN(v.Fields?.iban)) +
    (assigned ? fact("Event", assigned.Name ? own(assigned.Name) : "Assigned to an event") : "") +
    (v.Wallet ? said("Wallet", lookup.get(v.Wallet)?.Data.Label) : "") +
    (v.Bar ? said("Bar", lookup.get(v.Bar)?.Data.Label) : "") +
    (v.Reference && !isImportedBooking(row)
      ? linked?.Data.Label ? fact("Reference", described(linked)) : said("Reference", v.Reference)
      : "") +
    (allocations.length ? pair("Allocation", allocations.join(" · ")) : "") +
    (stated ? said(stated.Proof === "own" ? "Substitute receipt" : "No receipt needed", stated.Reason) : "") +
    (!v.Note || (row.Revision > 1 ? history : isImportedBooking(row)) ? "" : said(row.Revision > 1 ? "Correction reason" : "Note", v.Note)) +
    "</dl>";
}

// A receipt of a booking, as the server gives it out for that booking alone.
export const receiptAddress = (event, booking, file) =>
  "/api/booking-evidence?" + new URLSearchParams({ event: event.ID, booking, file: file.ID, revision: file.Revision });

export const attachButton = (row, text = "Attach receipt") =>
  '<button type="button" class="secondary" data-attach-to="' + esc(row.ID) + '" aria-haspopup="dialog">' + text + "</button>";

const standsIn = '<div class="own-receipt"></div>';
const askedHere = '<section class="booking-questions"></section>';
// canAttach: whether a receipt can be attached to the booking here. requests:
// whether its receipt can be asked for, or was: then a card of its own says how
// that stands (receipt-request.js) and has the button to attach one.
// history: whether its changes are told, in the place left for them here
// (booking-history.js). stands: whether it has a place for what stands in for
// its receipt (own-receipt.js). talks: whether it has a place for what an
// auditor asks about it (booking-questions.js).
export function bookingDetail(row, entries, event, { assigned, canAttach = false, number, partner, requests = false, history = false, stands = false, talks = false } = {}) {
  const v = row.Data;
  const related = entries.filter(item => item.Data.Reference === row.ID);
  const hasEventAllocations = event.General && row.Kind === "income";
  // Entries come in the order of their random IDs; receipts are read by name.
  const receipts = related.filter(item => item.Kind === "attachment").sort((a, b) => byName(a.Data.Filename || a.Data.Label, b.Data.Filename || b.Data.Label));
  const docs = receipts.map(item => {
    const file = item.Data;
    const opens = 'data-receipt="' + esc(item.ID) + '" href="' + esc(receiptAddress(event, row.ID, item));
    // Its own words, where they say more than the booking and the file name.
    const words = file.Label && file.Label !== v.Label && file.Label !== file.Filename ? " · " + own(file.Label) : "";
    // The document has no line of its own in the list to correct it from.
    const correct = canAttach ? '<button type="button" class="secondary" data-edit="' + esc(item.ID) + '" aria-haspopup="dialog">Edit</button>' : "";
    return "<li><strong>" + own(file.Filename || file.Label) + "</strong>" + words +
      (fileAvailable(file) ? '<div class="actions"><a target="_blank" rel="noopener" ' + opens + '">Open receipt</a><a download ' + opens + '&amp;download=1">Download</a>' + correct + '</div><div class="hint" role="status"></div>'
        : " · File pending" + (correct && '<div class="actions">' + correct + "</div>")) + "</li>";
  });
  for (const item of related.filter(item => item.Kind === "original" && fileAvailable(item.Data))) {
    docs.push("<li><strong>" + described(item) + " · " + esc(item.Data.Number) +
      '</strong> <button type="button" class="secondary" data-format="PDF" data-file="' + esc(item.ID) + '">Save original PDF</button></li>');
  }
  return bookingHead(row) + bookingFacts(row, entries, { assigned, number, partner, history }) + sourceDetails(row, entries) + (talks ? askedHere : "") +
    (history ? "<section><h3>History</h3><div data-booking-history>Loading…</div></section>" : "") +
    (hasEventAllocations ? '<section><h3>Event allocations</h3><div data-receipt-links role="status">Loading…</div></section>' : "") +
    "<section><h3>Supporting documents</h3>" + (docs.length ? '<ul class="booking-documents">' + docs.join("") + "</ul>" : requests || row.Own ? "" : "<p>No linked documents.</p>") +
    (stands && row.Own ? standsIn : "") +
    (requests ? '<div class="receipt-request"></div>' : canAttach ? '<div class="actions">' + attachButton(row) + "</div>" : "") +
    (stands && !row.Own ? standsIn : "") +
    "</section>";
}
