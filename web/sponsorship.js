import { currentOriginal } from "./documents.js";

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

// The claims a payment reminder can be written for: an invoice issued, money
// still open and a pledge not withdrawn, with the invoice in force and the
// latest reminder.
export function remindableClaims(rows) {
  return sponsorshipStatus(rows)
    .filter((c) => c.outstanding > 0 && c.pledge !== "Zurückgezogen")
    .map((c) => ({ ...c, invoice: currentOriginal(rows, c.claim.ID), reminder: currentOriginal(rows, c.claim.ID, "reminder") }))
    .filter((c) => c.invoice);
}
// Open invoices issued more than the given days before the day, oldest first;
// one reminded within those days waits until they have passed again.
export function overdueClaims(rows, day, days = 30) {
  const before = new Date(Date.parse(day + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);
  return remindableClaims(rows)
    .filter((c) => c.invoice.date < before && (!c.reminder || c.reminder.date < before))
    .sort((a, b) => a.invoice.date.localeCompare(b.invoice.date) || a.invoice.number - b.invoice.number);
}
