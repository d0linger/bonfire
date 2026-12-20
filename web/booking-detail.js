import { eur, financialLabel, summary, types } from "./domain.js";
import { attachmentAvailable } from "./evidence.js";
import { dat, described, describedText, esc, flowAmount, own } from "./workplace.js";

export const isImportedBooking = (r) => r?.ID.startsWith("import:") && ["income", "expense"].includes(r.Kind);

const pair = (title, value) => "<dt>" + esc(title) + "</dt><dd>" + esc(value || "Not assigned") + "</dd>";
// A fact whose value is the user's own wording rather than interface text.
const fact = (title, markup) => "<dt>" + esc(title) + "</dt><dd>" + (markup || "Not assigned") + "</dd>";
const said = (title, value) => fact(title, own(value));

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

// assigned: the event a booking of the general cashbook is assigned to.
// canAttach: whether a receipt can be attached to the booking here.
export function bookingDetail(row, entries, event, workspace, assigned, canAttach = false, number) {
  const v = row.Data, lookup = new Map(entries.map(item => [item.ID, item]));
  const related = entries.filter(item => item.Data.Reference === row.ID);
  const hasEventAllocations = event.General && row.Kind === "income";
  const contact = lookup.get(v.Contact);
  const effect = summary([row]);
  const claimPaid = entries.filter((r) => r.Kind === "payment" && r.Data.Reference === row.ID).reduce((n, r) => n + (r.Data.Amount || 0), 0);
  const docs = related.filter(item => item.Kind === "attachment").map(item => {
    const file = item.Data;
    const url = "/api/booking-evidence?" + new URLSearchParams({event: event.ID, booking: row.ID, file: item.ID, revision: item.Revision});
    return "<li><strong>" + own(file.Filename || file.Label) + "</strong>" +
      (attachmentAvailable(file) ? '<div class="actions"><a target="_blank" rel="noopener" href="' + esc(url) +
        '">Open receipt</a><a download href="' + esc(url + "&download=1") + '">Download</a></div>' : " · File pending") + "</li>";
  });
  for (const item of related.filter(item => item.Kind === "original" && item.Data.PDF)) {
    docs.push("<li><strong>" + described(item) + " · " + esc(item.Data.Number) +
      '</strong> <button type="button" class="secondary" data-format="PDF" data-file="' + esc(item.ID) + '">Save original PDF</button></li>');
  }
  const linked = lookup.get(v.Reference);
  const allocations = Object.entries(v.Allocations || {}).map(([id, n]) =>
    (lookup.get(id)?.Data.Label ? describedText(lookup.get(id)) : "Linked entry") + " · " + eur(n));
  return "<p><strong>" + described(row) + '</strong></p><p class="booking-amount">' + esc(flowAmount(row)) + "<small>" +
    esc([types[row.Kind], v.Method && financialLabel(v.Method)].filter(Boolean).join(" · ")) + '</small></p><dl class="booking-facts">' +
    pair("Date", dat(v.Date)) + (number ? pair("Journal number", String(number)) : "") + pair("Transaction", types[row.Kind]) + pair("Amount", eur(v.Amount)) +
    // A claim is not money received: what was paid on it and what is still
    // open say more than its effect on the totals.
    (row.Kind === "sponsorship"
      ? pair("Paid", eur(claimPaid)) + pair("Open", eur(Math.max(0, (v.Amount || 0) - claimPaid)))
      : pair("Net receipts less payments", eur(effect.ear)) + pair("Effect on result", eur(effect.result))) +
    pair("Source workspace", workspace) + said("Category", v.Category) +
    (v.Method ? pair("Payment method", financialLabel(v.Method)) : "") +
    said("Account / source", lookup.get(v.Account)?.Data.Label || v.Account) +
    (v.To ? said("Destination", lookup.get(v.To)?.Data.Label || v.To) : "") +
    (contact?.Kind === "contact" ? said("Contact", contact.Data.Label) : pair("Contact", v.Contact ? "Linked contact" : "")) +
    (assigned
      ? fact("Event", assigned.Name ? own(assigned.Name) : "Assigned to an event")
      : hasEventAllocations ? "" : said("Event", event.General ? "" : event.Name)) +
    (v.Wallet ? said("Wallet", lookup.get(v.Wallet)?.Data.Label) : "") +
    (v.Bar ? said("Bar", lookup.get(v.Bar)?.Data.Label) : "") +
    (v.Reference && !isImportedBooking(row)
      ? linked?.Data.Label ? fact("Reference", described(linked)) : said("Reference", v.Reference)
      : "") +
    (allocations.length ? pair("Allocation", allocations.join(" · ")) : "") +
    (v.Note && (!isImportedBooking(row) || row.Revision > 1) ? said(row.Revision > 1 ? "Correction reason" : "Note", v.Note) : "") +
    "</dl>" + sourceDetails(row, entries) +
    (hasEventAllocations ? '<section><h3>Event allocations</h3><div data-receipt-links role="status">Loading…</div></section>' : "") +
    "<section><h3>Supporting documents</h3>" + (docs.length ? '<ul class="booking-documents">' + docs.join("") + "</ul>" : "<p>No linked documents.</p>") +
    (canAttach ? '<div class="actions"><button type="button" class="secondary" data-attach-to="' + esc(row.ID) + '" aria-haspopup="dialog">Attach receipt</button></div>' : "") +
    "</section>";
}
