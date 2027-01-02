import { assignedAmount, assignedSummary, counted, movesCash, pooledRevenue, eur, summary } from "./domain.js";
import { verbatim } from "./i18n.js";
import { dat, described, esc } from "./workplace.js";

const amount = (rows) => rows.reduce((n, r) => n + (r.Data.Amount ?? 0), 0);
const settlement = (r) =>
  r.ID === "settlement-total" || r.ID.startsWith("settlement:");

export function festivalStatement(rows) {
  const wallets = rows.filter((r) => r.Kind === "wallet" && !r.Data.Retired);
  const counts = rows.filter((r) => r.Kind === "count");
  const separate = wallets.map((w) =>
    counted(
      rows.filter((r) => !settlement(r)),
      w.ID,
    ),
  );
  const together = counts.some(
    (r) => r.Data.Fields?.countScope === "all" && r.Data.Phase === "Ende",
  );
  const derived = together
    ? pooledRevenue(rows.filter((r) => !settlement(r)))
    : wallets.length && separate.every((v) => v != null)
      ? separate.reduce((a, b) => a + b, 0)
      : null;
  const line = (title, details) => ({ title, details, value: amount(details) });
  const by = (k) => rows.filter((r) => r.Kind === k);
  const cash = [
    ...[
      ["Opening change float", "Anfang"],
      ["Counted closing balance", "Ende"],
    ].map(([t, p]) => {
      const found = counts.filter((r) => r.Data.Phase === p);
      return { ...line(t, found), value: found.length ? amount(found) : null };
    }),
    ...[
      ["Change top-ups", "supply"],
      ["Cash collections", "skim"],
      ["Cashback to guests", "cashback"],
    ].map(([t, k]) => line(t, by(k))),
  ];
  const claims = new Map(by("sponsorship").map((r) => [r.ID, r]));
  const ordinary = (r) =>
    claims.get(r.Data.Reference)?.Data.Fields?.claimType === "invoice";
  // The combined count covers retired wallets as well.
  const walletIDs = (together ? by("wallet") : wallets).map((w) => w.ID);
  const countedRows = rows.filter(
    (r) =>
      ["count", "supply", "skim", "cashback", "transfer"].includes(r.Kind) ||
      (!settlement(r) && (r.Data.Method === "Bar" || movesCash(r, walletIDs))),
  );
  const result = [
    {
      title: "Cash takings from counts",
      value: derived,
      details: countedRows,
    },
    line(
      "Other income",
      by("income").filter((r) => !settlement(r)),
    ),
    line("Advance sales", by("presale")),
    line(
      "Sponsorship payments",
      by("payment").filter((r) => !ordinary(r)),
    ),
    line("Invoice payments", by("payment").filter(ordinary)),
    line("Donations", by("donation")),
    line("Card sales", by("card")),
    ...[
      ["Refunds", "refund"],
      ["Direct expenses", "expense"],
      ["Personal advances", "outlay"],
      ["Provider fees", "fee"],
    ].map(([t, k]) => ({ ...line(t, by(k)), value: -amount(by(k)) })),
  ];
  // Cashbook bookings assigned to the event: never counted takings, which
  // a wallet allocation attributes instead.
  const assigned = by("assigned");
  if (assigned.length)
    result.push({ title: "From the cashbook", details: assigned, value: assignedSummary(assigned).result });
  // An event without bookings has the result its settlement sheet states.
  const sheet = by("sheet");
  if (sheet.length)
    result.push({ title: "According to the settlement sheet", details: sheet, value: assignedSummary(sheet).result });
  const booked = rows.filter((r) => !settlement(r));
  const total =
    derived == null && (wallets.length || counts.length)
      ? null
      : (derived ?? 0) + summary(booked).result + assignedSummary([...assigned, ...sheet]).result;
  return { cash, result, total, together };
}

// An amount that depends on a missing count is shown as outstanding, never as zero.
const statementAmount = (value) =>
  value == null ? '<span class="unknown">Count outstanding</span>' : esc(eur(value));
/**
 * The event's financial statement. With last year's event, each line also
 * shows last year's figure, and a line only last year had is listed with
 * nothing this year.
 * @param {any[]} rows @param {{ name: string, yearName: string, rows: any[] } | null} [previous]
 */
export function festivalPanel(rows, previous = null) {
  const f = festivalStatement(rows);
  const before = previous && festivalStatement(previous.rows);
  const earlier = (lines) => new Map(lines.map((l) => [l.title, l.value]));
  const along = (lines, past) =>
    past ? [...lines, ...past.filter((l) => !lines.some((x) => x.title === l.title)).map((l) => ({ ...l, details: [], value: 0 }))] : lines;
  const lastYear = (value) =>
    '<span class="num previous"><span class="visually-hidden">Last year</span> ' + statementAmount(value) + "</span>";
  const block = (title, lines, past) =>
    "<h3>" +
    title +
    "</h3>" +
    along(lines, past)
      .map(
        (l) =>
          '<details class="statement-line"><summary><span class="statement-row"><span>' +
          esc(l.title) +
          '</span><span class="num">' +
          statementAmount(l.value) +
          "</span>" +
          (past ? lastYear(earlier(past).has(l.title) ? earlier(past).get(l.title) : 0) : "") +
          "</span></summary>" +
          (l.details
            .map(
              (r) =>
                "<p>" +
                (r.Kind === "sheet"
                  ? (r.Data.Type === "income" ? "Income" : "Expenses") + " · " + described(r)
                  : esc(dat(r.Data.Date)) + " · " + described(r)) +
                " · " +
                eur(r.Kind === "assigned" || r.Kind === "sheet" ? assignedAmount(r) : (r.Data.Amount ?? 0)) +
                "</p>",
            )
            .join("") || "<p>No postings.</p>") +
          "</details>",
      )
      .join("");
  return (
    '<section id="event-statement"' + (before ? ' class="statement-compare"' : "") + "><h2>Event financial statement</h2>" +
    (before
      ? '<p class="statement-prior"><span>Last year</span><strong>' + esc(verbatim(previous.name)) + "</strong>" +
        (previous.yearName ? "<span>" + esc(verbatim(previous.yearName)) + "</span>" : "") + "</p>" +
        '<p class="statement-head" aria-hidden="true"><span></span><span>This year</span><span>Last year</span></p>'
      : "") +
    block("Cash", f.cash, before?.cash) +
    block("Event result", f.result, before?.result) +
    '<p class="statement-total"><span>Result</span><span class="num' +
    (f.total < 0 ? " negative" : "") +
    '">' +
    statementAmount(f.total) +
    "</span>" +
    (before ? lastYear(before.total).replace('class="num previous"', 'class="num previous' + (before.total < 0 ? " negative" : "") + '"') : "") +
    "</p></section>"
  );
}
