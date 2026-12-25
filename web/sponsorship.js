import { currentOriginal, invoiceAgrees, invoicedCents } from "./documents.js";

export function sponsorshipStatus(rows) {
  const byID = new Map(rows.map((r) => [r.ID, r]));
  const claims = new Map(
    rows
      .filter((r) => r.Kind === "sponsorship")
      .map((r) => [
        r.ID,
        {
          claim: r,
          paid: 0,
          originals: [],
          pledge: r.Data.Fields?.pledge || "Offen",
        },
      ]),
  );
  const receipts = new Map(
    rows
      .filter((r) => r.Kind === "dispatch")
      .map((r) => [r.Data.Reference, r.Data.Status]),
  );
  for (const row of rows) {
    if (row.Kind === "payment") {
      const claim = claims.get(row.Data.Reference);
      if (claim) claim.paid += row.Data.Amount;
    }
    if (row.Kind === "original") {
      const parent = byID.get(row.Data.Reference);
      const claim = claims.get(
        parent?.Kind === "payment" ? parent.Data.Reference : parent?.ID,
      );
      if (claim)
        claim.originals.push({
          id: row.ID,
          number: row.Data.Number,
          dispatch: receipts.get(row.ID) || "Ohne Versandvermerk",
        });
    }
  }
  return [...claims.values()].map((claim) => ({
    ...claim,
    outstanding: claim.claim.Data.Amount - claim.paid,
    originals: claim.originals.sort((a, b) => a.number - b.number),
  }));
}

// Sponsorships whose money is to come by bank transfer and is still open,
// the earliest due first: each waits until its arrival is confirmed.
export function expectedTransfers(rows) {
  return sponsorshipStatus(rows)
    .filter((c) => c.claim.Data.Fields?.settlement === "transfer" && !c.claim.Data.Retired && c.outstanding > 0 && c.pledge !== "Zurückgezogen")
    .sort((a, b) =>
      (a.claim.Data.Fields?.due || a.claim.Data.Date || "").localeCompare(b.claim.Data.Fields?.due || b.claim.Data.Date || "") ||
      (a.claim.Data.Date || "").localeCompare(b.claim.Data.Date || ""));
}
// The claims a payment reminder can be written for: an invoice issued, money
// still open and a pledge not withdrawn, with the invoice in force and the
// latest reminder.
export function remindableClaims(rows) {
  return sponsorshipStatus(rows)
    .filter((c) => c.outstanding > 0 && c.pledge !== "Zurückgezogen")
    .map((c) => {
      const invoice = currentOriginal(rows, c.claim.ID);
      // A claim changed since its invoice needs a corrected invoice before a reminder.
      return {
        ...c, invoice, reminder: currentOriginal(rows, c.claim.ID, "reminder"),
        agrees: invoiceAgrees(invoice, c.claim.Data.Amount ?? 0), invoiced: invoicedCents(invoice),
      };
    })
    .filter((c) => c.invoice);
}
const daysBefore = (day, days) => new Date(Date.parse(day + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);
// Where no due date was agreed with the sponsor, an invoice has this long.
export const paymentDays = 30;
// A reminder is sent again once the one before has had its days; the next is
// a round of its own.
export const remindAgain = (reminder, day, days = 30) => !reminder || reminder.date < daysBefore(day, days);
// Open invoices whose due day has passed, the longest overdue first; one
// reminded lately waits until it can be reminded again.
export function overdueClaims(rows, day) {
  return remindableClaims(rows)
    .map((c) => ({ ...c, due: c.claim.Data.Fields?.due || daysBefore(c.invoice.date, -paymentDays) }))
    .filter((c) => c.due < day && remindAgain(c.reminder, day))
    .sort((a, b) => a.due.localeCompare(b.due) || a.invoice.date.localeCompare(b.invoice.date) || a.invoice.number - b.invoice.number);
}
