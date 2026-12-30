import { priceCategoryLabel, financialLabel, types, denom, today, differingBalances, standingBalances } from "./domain.js";
import { lineCents } from "./positions.js";
import registry from "./variables.json" with { type: "json" };

export function invoiceReference(bill, number) {
  return (
    bill.Fields?.paymentRef?.trim() ||
    bill.Reference?.trim() ||
    (number ? "Rechnung " + number : bill.Label)
  );
}

// The entries a balance counts: in total mode the moves between accounts and
// wallets leave the total alone, as on the server (period.go).
const totalKinds = new Set("actual opening income payment donation presale card deposit expense reimbursement fee deposit-return refund".split(" "));
const moveKinds = new Set("transfer return skim supply payout cashback".split(" "));
// Whether an event starts at zero for a report from start on: never for the
// general cashbook, and for a period only when nothing the balance counts lies
// before it, as the period close decides. Undated entries count as before.
export function zeroStart(general, rows, start, accounts) {
  if (general) return false;
  if (!start) return true;
  return !rows.some((r) => r.Data?.Amount != null && (totalKinds.has(r.Kind) || (accounts && moveKinds.has(r.Kind))) &&
    (!r.Data.Date || r.Data.Date < start));
}

// zeroOpening: an event without a recorded opening balance starts at zero;
// its change money lives in the wallets and is never revenue.
export function closure(rows, accounts, closed, definitions = rows, periodEnd, zeroOpening = false) {
  const differing = differingBalances(rows, accounts);
  rows = standingBalances(rows, accounts);
  const expected = new Map(),
    observed = new Map();
  const ambiguous = new Set(), openings = new Set(), lastPosting = new Map(), observedOn = new Map();
  const configured = new Map(accounts ? definitions
    .filter(r => (r.Kind === "account" || r.Kind === "wallet") &&
      (!periodEnd || !r.Data.Date || r.Data.Date <= periodEnd))
    .map(r => [r.ID, r.Data.Label]) : []);
  for (const id of configured.keys()) expected.set(id, 0);
  // An event without an opening balance starts its total at zero.
  if (zeroOpening && !accounts && !rows.some((r) => r.Kind === "opening")) expected.set("Gesamt", 0);
  let date = null;
  function recordDate(id, data) {
    const postings = lastPosting.get(id) || [];
    postings.push(data);
    lastPosting.set(id, postings);
  }
  for (const { Kind: k, Data: d } of rows) {
    if (d.Amount == null) continue;
    const id = accounts ? d.Account || "" : "Gesamt";
    if (k === "opening") {
      if (openings.has(id)) ambiguous.add(id);
      openings.add(id);
    }
    if (k === "actual") {
      if (observed.has(id)) ambiguous.add(id);
      observedOn.set(id, d);
      observed.set(id, d.Amount);
      if (!date || d.Date > date) date = d.Date;
      continue;
    }
    const sign = [
      "income",
      "donation",
      "payment",
      "presale",
      "card",
      "opening",
      "deposit",
    ].includes(k)
      ? 1
      : [
            "expense",
            "fee",
            "reimbursement",
            "refund",
            "deposit-return",
          ].includes(k)
        ? -1
        : 0;
    if (sign) {
      expected.set(id, (expected.get(id) || 0) + d.Amount * sign);
      recordDate(id, d);
    }
    if (
      accounts &&
      ["transfer", "payout", "supply", "skim", "return", "cashback"].includes(k)
    ) {
      expected.set(id, (expected.get(id) || 0) - d.Amount);
      expected.set(d.To, (expected.get(d.To) || 0) + d.Amount);
      recordDate(id, d);
      recordDate(d.To, d);
    }
  }
  const ids = new Set([...expected.keys(), ...observed.keys()]);
  for (const [id, actual] of observedOn) {
    const order = BigInt(actual.BalanceOrder || 0);
    if (order <= 0n || lastPosting.get(id)?.some(posting => {
      const posted = BigInt(posting.BalanceOrder || 0);
      return posting.Date > actual.Date || posted <= 0n || posted >= order;
    })) ambiguous.add(id);
  }
  // A balance within the year that differs from the book leaves its account open.
  for (const { Data: d } of differing) ambiguous.add(accounts ? d.Account || "" : "Gesamt");
  const complete =
    accounts &&
    ids.size > 0 &&
    [...ids].every(k => configured.has(k));
  const bookKnown = (openings.size > 0 || zeroOpening) && (!accounts || complete);
  const known =
    bookKnown &&
    ambiguous.size === 0 &&
    observed.size > 0 &&
    [...ids].every(k => observed.has(k) && expected.has(k));
  const status = known ? "confirmed" : observed.size ? "partial" : "missing";
  const add = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const lines = accounts
    ? [...ids]
        .map((k) => ({
          account_id: k || null,
          label: configured.get(k) || k || "Unassigned",
          actual_status: !observed.has(k) ? "missing" : ambiguous.has(k) ? "partial" : "confirmed",
          theoretical_cents: bookKnown ? expected.get(k) : null,
          actual_cents: ambiguous.has(k) ? null : observed.get(k) ?? null,
          difference_cents:
            bookKnown && !ambiguous.has(k) && observed.has(k)
              ? observed.get(k) - expected.get(k)
              : null,
        }))
    : null;
  return {
    "report.closing": {
      book_balance_cents: bookKnown ? add(expected) : null,
      actual_status: status,
      actual_closing_cents: known ? add(observed) : null,
      difference_cents: known ? add(observed) - add(expected) : null,
      actual_as_of: known ? date : null,
      account_allocation_enabled: accounts,
      account_allocation_complete: complete,
      account_lines: lines,
    },
    "report.review": { status: "preparation", independent_review: "not_recorded" },
    "report.export_set": {
      completeness_status: known && closed && [...ids].every(id => observed.get(id) === expected.get(id)) ? "complete" : "incomplete",
    },
  };
}

export function exportContext(i, s, rows, opts) {
  const r = rows.find((r) => r.ID === opts.subject),
    v = r?.Data || {},
    p = i === 1 ? rows.find((x) => x.ID === v.Reference) : r,
    bill = p?.Data || {},
    org = rows.find((x) => x.Kind === "organization")?.Data || {},
    recipient =
      rows.find((x) => x.ID === (bill.Contact || v.Contact))?.Data || {},
    period = rows.find((x) => x.ID === opts.period)?.Data;
  const selected = period
    ? rows.filter((x) => x.Data.Date >= period.Date && x.Data.Date <= period.To)
    : rows;
  const prices = rows
    .filter((x) => x.Kind === "price")
    .map((x) => ({
      internal_label: x.Data.Label,
      guest_label: x.Data.Fields?.guest || x.Data.Label,
      variant: x.Data.Variant,
      unit: x.Data.Unit,
      price_cents: x.Data.Amount,
      allergens: x.Data.Fields?.allergens || "",
      side_or_supplier_note: x.Data.Note || "",
    }));
  const lines = bill.Lines?.length
    ? bill.Lines.map((l) => ({
        quantity: l.QuantityMilli / 1000,
        description: l.Description,
        unit_price_cents: l.UnitCents,
        amount_cents: lineCents(l),
      }))
    : [
        {
          quantity: 1,
          description: bill.Label,
          unit_price_cents: bill.Amount,
          amount_cents: bill.Amount,
        },
      ];
  const mode =
    i === 7
      ? !r
        ? "blank"
        : r.Kind === "plan"
          ? "plan"
          : v.Status === "Bestätigt"
            ? "confirmed"
            : "unconfirmed"
      : i === 8
        ? opts.bar
          ? "bar"
          : "event"
        : undefined;
  const result = Object.fromEntries(
    registry.map((x) => [x.token.slice(2, -2), null]),
  );
  Object.assign(result, {
    "organization.name": org.Label || opts.organization || "Fire brigade",
    "organization.address": org.Address,
    "organization.logo_asset_id": org.File ? "organization" : null,
    "organization.contact": org.Fields?.contact,
    "recipient.display_name": recipient.Label,
    "recipient.address": recipient.Address,
    "recipient.salutation": recipient.Fields?.salutation,
    "document.id": opts.documentID || crypto.randomUUID(),
    "document.number": opts.number || null,
    "document.issue_date": opts.date || today(),
    "document.issue_place": org.Fields?.place,
    "document.service_date_or_period": bill.Fields?.service,
    "document.title": opts.title,
    "document.notes": v.Note,
    "document.predecessor_id": v.Fields?.predecessor,
    "event.id": s.event.ID,
    "event.name": s.event.Name,
    "event.date_or_period": [s.event.Starts, s.event.Ends],
    "event.template_bundle_version_id": opts.versionID,
    "invoice.lines": lines,
    "invoice.total_cents": bill.Amount,
    "invoice.due_date": bill.Fields?.due,
    "payment.mode": financialLabel(v.Method),
    "payment.confirmation_id": ["payment", "donation"].includes(r?.Kind)
      ? r.ID
      : null,
    "payment.received_date": v.Date,
    "payment.received_cents": v.Amount,
    "payment.cash_account_id": v.Wallet,
    "payment.account_holder": org.Fields?.holder,
    "payment.bank_name": org.Fields?.bank,
    "payment.iban": org.Fields?.IBAN,
    "payment.reference":
      i === 0 ? invoiceReference(bill, opts.number) : v.Reference,
    // A thank-you letter names a sponsorship the same way.
    "donation.id": r?.Kind === "donation" || (i === 6 && r?.Kind === "sponsorship") ? r.ID : null,
    "donation.amount_cents": r?.Kind === "donation" || (i === 6 && r?.Kind === "sponsorship") ? v.Amount : null,
    "donor.given_name": recipient.Fields?.given,
    "donor.family_name": recipient.Fields?.family,
    "donor.address": recipient.Address,
    "donation.reporting_status": financialLabel(v.Status),
    "collector.display_name":
      mode === "confirmed" ? v.Fields?.confirmedBy : v.Reference,
    "collector.signature": v.Fields?.signature,
    "legal.invoice_tax_block_id": org.Fields?.legal,
    "legal.donation_receipt_block_id": org.Fields?.donationLegal,
    "purpose.text_block_id": org.Fields?.purpose,
    "price_list.version_id": rows
      .filter((x) => x.Kind === "price")
      .map((x) => x.ID + "@" + x.Revision)
      .join(","),
    "price_list.sections": [
      ...new Set(
        rows.filter((x) => x.Kind === "price").map((x) => priceCategoryLabel(x.Data.Category)),
      ),
    ],
    "print_batch.copies":
      i === 3 || i === 4
        ? opts.copies ?? (i === 3 ? 3 : 7)
          : i === 5 && Number(opts.guestCopies) === 2
            ? 2
            : 1,
    "print_batch.header_label": opts.title,
    "print_batch.header_value": s.event.Name,
    "print_batch.third_column_label": "",
    "wallet.id": v.Wallet || null,
    "bar.id": i === 8 ? opts.bar || null : v.Bar || null,
    "cash_count.lines":
      i === 7 && r && v.Pieces
        ? denom.map((n) => ({
            denomination_cents: n,
            count: v.Pieces?.[n] ?? 0,
          }))
        : [],
    "cash_count.manual_total_cents": v.Amount,
    "cash_count.phase": r?.Kind === "plan" ? "allocation" : ({ Anfang: "start", Übergabe: "handover", Zwischenstand: "handover", Ende: "end" })[v.Phase] || null,
    "cash_count.confirmed_at":
      mode === "confirmed" ? v.Fields?.confirmedAt : null,
    cash_movements: selected
      .filter((x) =>
        ["supply", "skim", "return", "cashback", "transfer"].includes(x.Kind),
      )
      .map((x) => ({ id: x.ID, kind: x.Kind, cents: x.Data.Amount })),
    "report.period": period
      ? { start: period.Date, end: period.To }
      : { start: s.event.Starts, end: s.event.Ends },
    "report.journal_rows": selected
      .filter((x) => x.Data.Amount != null)
      .map((x) => ({
        id: x.ID,
        art: types[x.Kind],
        datum: x.Data.Date,
        betrag: x.Data.Amount,
      })),
    "report.evidence_items": selected
      .filter((x) => x.Kind === "attachment")
      .map((x) => ({ id: x.ID, name: x.Data.Filename })),
    // A period shows the event's zero start only where nothing lies before it.
    ...closure(selected, s.event.Accounts, !!s.closed && !period, rows, period?.To, zeroStart(s.event.General, rows, period?.Date, s.event.Accounts)),
    render_mode: mode,
  });
  if (i === 2 && s.donorAccess)
    result["donor.birth_date"] = recipient.Fields?.birth;
  for (const key of [
    "quantity",
    "description",
    "unit_price_cents",
    "amount_cents",
  ])
    result["invoice.lines[]." + key] = lines.map((l) => l[key]);
  for (const key of [
    "internal_label",
    "guest_label",
    "variant",
    "unit",
    "price_cents",
    "allergens",
    "side_or_supplier_note",
  ])
    result["price_list.items[]." + key] = prices.map((p) => p[key]);
  return result;
}
