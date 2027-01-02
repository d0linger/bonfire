// The cashbook's report on paper, as the club's annual report has it: the
// opening balance per account, every booking up to a day with its number,
// the totals and the result, the balance on that day and, for the cash
// audit, the lines the auditors sign. The protocol of an audit looks alike.
import { jsPDF } from "jspdf";
import { auditChanges, auditFacts, auditFingerprint, auditResult } from "./cash-audit.js";
import { eur, today } from "./domain.js";
import { standardFontText } from "./pdf-text.js";
import { pngSize } from "./letter.js";
import { documentDate, inLanguage, tr } from "./document-text.js";

const left = 15,
  right = 195,
  bottom = 282;
// Number, date, text, expenses, income. Whom a booking is with stays out of both reports: the
// brigade asked for that twice. The Excel files have it, as the brigade's own yearly file does.
const columns = [
  [12, "No.", "left"],
  [22, "Date", "left"],
  [96, "Subject", "left"],
  [25, "Expenses", "right"],
  [25, "Income", "right"],
];
// From one line of a wrapped cell to the next.
const step = 3.7;

function cut(pdf, text, measure) {
  const value = String(text ?? "");
  if (pdf.getTextWidth(value) <= measure) return value;
  let kept = value;
  while (kept && pdf.getTextWidth(kept + "…") > measure) kept = kept.slice(0, -1);
  return kept + "…";
}

// Lines of label and amount, with a total line when asked.
function balances(pdf, y, heading, items, total) {
  pdf.setFont("helvetica", "bold").setFontSize(11).text(heading, left, y);
  y += 6;
  pdf.setFont("helvetica", "normal").setFontSize(10);
  for (const item of items) {
    // A long list goes on on the next page, under its heading again.
    if (y > bottom) {
      pdf.addPage();
      pdf.setFont("helvetica", "bold").setFontSize(11).text(heading, left, 20);
      pdf.setFont("helvetica", "normal").setFontSize(10);
      y = 26;
    }
    pdf.text(cut(pdf, item.label, 120), left, y).text(item.amount, right, y, { align: "right" });
    y += 5.5;
  }
  if (total) {
    pdf.setLineWidth(0.2).line(130, y - 3.8, right, y - 3.8);
    pdf.setFont("helvetica", "bold").text(total.label, left, y).text(total.amount, right, y, { align: "right" });
    y += 5.5;
  }
  return y + 3;
}

// Each account with its opening balance and its balance on the report's day,
// as the annual report lists them, then the book balance they add up to.
function accountTable(pdf, y, accounts) {
  const at = [left, 140, right];
  const row = (cells, bold) => {
    if (y > bottom) {
      pdf.addPage();
      y = 20;
    }
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(10);
    pdf.text(cut(pdf, cells[0], 95), at[0] + 1, y);
    pdf.text(cells[1], at[1] - 1, y, { align: "right" }).text(cells[2], at[2] - 1, y, { align: "right" });
    y += 5.5;
  };
  if (y > bottom - 30) {
    pdf.addPage();
    y = 20;
  }
  pdf.setFont("helvetica", "bold").setFontSize(11).text(accounts.heading, left, y);
  y += 6;
  pdf.setFontSize(9).setFillColor(235, 235, 235).rect(left, y - 4, right - left, 6, "F");
  pdf.text(tr("Account"), at[0] + 1, y).text(tr("Opening balance"), at[1] - 1, y, { align: "right" });
  pdf.text(accounts.current, at[2] - 1, y, { align: "right" });
  y += 6.5;
  for (const account of accounts.rows) row([account.label, account.opening, account.current]);
  pdf.setLineWidth(0.2).line(left, y - 3.8, right, y - 3.8);
  row([tr("Total"), accounts.total.opening, accounts.total.current], true);
  row([tr("Book balance"), "", accounts.book], true);
  if (accounts.difference) row([tr("Difference to the book balance"), "", accounts.difference], true);
  return y + 3;
}

function tableHead(pdf, y) {
  pdf.setFont("helvetica", "bold").setFontSize(9).setFillColor(235, 235, 235).rect(left, y - 4, right - left, 6, "F");
  let x = left;
  for (const [width, title, align] of columns) {
    pdf.text(tr(title), align === "right" ? x + width - 1 : x + 1, y, { align });
    x += width;
  }
  return y + 6;
}

// The head of a report: who it is from, its title and what it covers.
function reportHead(pdf, report) {
  pdf.setProperties({ title: report.title });
  const y = 15;
  if (report.logo) {
    const [w, h] = pngSize(report.logo);
    if (w && h) {
      const scale = Math.min(70 / w, 24 / h);
      pdf.addImage("data:image/png;base64," + report.logo, "PNG", left, y, w * scale, h * scale, undefined, "FAST");
    }
  } else if (report.organization) pdf.setFont("helvetica", "bold").setFontSize(12).text(cut(pdf, report.organization, 90), left, y + 6);
  pdf.setFont("helvetica", "bold").setFontSize(16).text(report.title, right, y + 6, { align: "right" });
  pdf.setFont("helvetica", "normal").setFontSize(10).text(report.subtitle, right, y + 12, { align: "right" });
  return 47;
}

// The lines the auditors sign, below what they sign for.
function signatures(pdf, y, { names, place, date }, statement) {
  if (y > bottom - 45) {
    pdf.addPage();
    y = 25;
  }
  if (statement) pdf.setFont("helvetica", "bold").setFontSize(11).text(statement, left, y + 6);
  pdf.setFont("helvetica", "normal").setFontSize(10);
  if (place || date) pdf.text([place, documentDate(date)].filter(Boolean).join(", "), left, y + 14);
  y += 34;
  for (const [i, name] of names.entries()) {
    const x = i ? 115 : left;
    pdf.setLineWidth(0.2).line(x, y, x + 80, y);
    pdf.setFontSize(9).text(name || tr("Cash auditor"), x, y + 4.5);
  }
}

// Once every page is drawn.
function pageNumbers(pdf, title) {
  const pages = pdf.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    pdf.setPage(p);
    pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(120);
    pdf.text(title + " · " + tr("Page") + " " + p + " / " + pages, right, 292, { align: "right" });
    pdf.setTextColor(0);
  }
}

// The protocol of a cash audit, on one page unless its remarks or the changes
// since are many. Its figures are those the auditors saw; entries is the
// cashbook as it is now, to name what changed since.
export function auditProtocol({ audit, title, organization, logo, entries }, opts = {}) {
  return inLanguage(opts.language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    let y = reportHead(pdf, { title, organization, logo, subtitle: tr("Bookings up to") + " " + documentDate(audit.Until) });
    // Lines that go on on the next page where they do not fit.
    const paragraph = (text, x = left) => {
      for (const line of pdf.splitTextToSize(text, right - x)) {
        if (y > bottom) {
          pdf.addPage();
          y = 20;
        }
        pdf.text(line, x, y);
        y += 5;
      }
    };
    const heading = (text) => {
      if (y > bottom - 12) {
        pdf.addPage();
        y = 20;
      }
      pdf.setFont("helvetica", "bold").setFontSize(11).text(text, left, y);
      pdf.setFont("helvetica", "normal").setFontSize(10);
      y += 6;
    };
    pdf.setFont("helvetica", "normal").setFontSize(10);
    for (const [name, text] of [["Day of the audit", documentDate(audit.Day)], ...auditFacts({ ...audit, Note: "" }, (iso) => documentDate(iso))]) {
      pdf.setTextColor(90).text(tr(name), left, y).setTextColor(0);
      paragraph(tr(text), 75);
      y += 1;
    }
    const amount = (name, cents) => ({ label: tr(name), amount: eur(cents) }), open = audit.Opening != null;
    y = balances(pdf, y + 4, tr("The books"),
      [...(open ? [amount("Opening balance", audit.Opening)] : []), amount("Income", audit.Income), amount("Expenses", -audit.Spent)],
      open ? amount("Book balance", audit.Opening + audit.Income - audit.Spent) : null);
    heading(tr("Result of the audit"));
    pdf.setFont("helvetica", "bold").setFontSize(12);
    paragraph(tr(auditResult(audit)));
    pdf.setFont("helvetica", "normal").setFontSize(10);
    if (audit.Note) paragraph(audit.Note);
    y += 4;
    pdf.setTextColor(90).setFontSize(9);
    paragraph(tr("Fingerprint of the books") + ": " + auditFingerprint(audit) + ". " + tr("It stands for exactly these bookings and receipts, and BONFIRE shows it with this audit."));
    pdf.setTextColor(0).setFontSize(10);
    const changes = auditChanges(audit, entries, (iso) => documentDate(iso));
    if (changes.length) {
      y += 4;
      heading(tr("Changed since the audit") + " · " + tr("As of " + documentDate(today())));
      for (const { number, label, text } of changes) paragraph([number, label, ...text].map(tr).join(" · "));
    }
    signatures(pdf, y + 2, { names: audit.Auditors, place: audit.Place, date: audit.Day });
    pageNumbers(pdf, title);
    return pdf.output("blob");
  });
}

// report: { title, subtitle, organization, address, logo, openings, opening,
// lines: [{ number, date, text, out, in }], totals, result, closings,
// closing, accounts: { heading, current, rows: [{ label, opening, current }],
// total, book, difference } | null, audit: { names, place, date } | null }.
export function cashReport(report, opts = {}) {
  return inLanguage(opts.language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    let y = balances(pdf, reportHead(pdf, report), report.openingHeading, report.openings, report.opening);
    if (y > bottom - 12) {
      pdf.addPage();
      y = 18;
    }
    y = tableHead(pdf, y + 2);
    pdf.setFont("helvetica", "normal").setFontSize(9);
    // A long text goes on below itself, as one paragraph: line breaks of its own
    // could make the row taller than a page.
    const flat = (text) => (text || "").replace(/\s+/g, " ");
    for (const line of report.lines) {
      const cells = [String(line.number), documentDate(line.date), flat(line.text), line.out, line.in]
        .map((text, i) => pdf.splitTextToSize(text, columns[i][0] - 2));
      const more = step * (Math.max(...cells.map((lines) => lines.length)) - 1);
      if (y + more > bottom) {
        pdf.addPage();
        y = tableHead(pdf, 20);
        pdf.setFont("helvetica", "normal").setFontSize(9);
      }
      let x = left;
      for (const [i, [width, , align]] of columns.entries()) {
        for (const [n, text] of cells[i].entries()) if (text) pdf.text(text, align === "right" ? x + width - 1 : x + 1, y + n * step, { align });
        x += width;
      }
      y += more;
      pdf.setDrawColor(220).setLineWidth(0.1).line(left, y + 1.6, right, y + 1.6).setDrawColor(0);
      y += 5.2;
    }
    if (y > bottom - 20) {
      pdf.addPage();
      y = 20;
    }
    // The totals under their columns, then the result.
    const outAt = right - columns.at(-1)[0];
    pdf.setLineWidth(0.4).line(left, y - 2.5, right, y - 2.5);
    pdf.setFont("helvetica", "bold").setFontSize(9).text(tr("Total"), left + 1, y + 1.5);
    pdf.text(report.totals.out, outAt - 1, y + 1.5, { align: "right" }).text(report.totals.in, right - 1, y + 1.5, { align: "right" });
    y += 7;
    pdf.setFontSize(10).text(report.result.label, left + 1, y).text(report.result.amount, right - 1, y, { align: "right" });
    y += 10;
    const closingHeight = report.accounts ? 12 + 5.5 * (report.accounts.rows.length + 4) : 12 + 5.5 * (report.closings.length + 1);
    if (y + closingHeight > bottom) {
      pdf.addPage();
      y = 20;
    }
    y = report.accounts ? accountTable(pdf, y, report.accounts) : balances(pdf, y, report.closingHeading, report.closings, report.closing);
    if (report.note) {
      pdf.setFont("helvetica", "italic").setFontSize(8.5).setTextColor(90);
      const note = pdf.splitTextToSize(report.note, right - left);
      // A note that would reach the page number goes on to the next page.
      if (y + note.length * 4 > bottom) {
        pdf.addPage();
        y = 20;
      }
      pdf.text(note, left, y);
      pdf.setTextColor(0);
      y += note.length * 4 + 4;
    }
    if (report.audit) signatures(pdf, y, report.audit, tr("Cash audited and found in order:"));
    pageNumbers(pdf, report.title);
    return pdf.output("blob");
  });
}

// A table of names and amounts, the amounts right of the names, going on on the next page under its captions.
function namedAmounts(pdf, y, { title, head, rows, note }) {
  const wide = Math.min(32, 118 / (head.length - 1)), at = (i) => right - 1 - wide * (head.length - 1 - i), names = right - left - wide * (head.length - 1) - 3;
  // What is too long for its column goes on below; the other captions stand beside its last line.
  const heads = pdf.setFont("helvetica", "bold").setFontSize(9) && head.map((text, i) => pdf.splitTextToSize(text, i ? wide - 2 : names)), more = (Math.max(...heads.map((lines) => lines.length)) - 1) * 3.6;
  const captions = () => {
    pdf.setFont("helvetica", "bold").setFontSize(9).setFillColor(235, 235, 235).rect(left, y - 4, right - left, 6 + more, "F");
    for (const [i, lines] of heads.entries()) for (const [n, text] of lines.entries()) pdf.text(text, i ? at(i) : left + 1, y + more - (lines.length - 1 - n) * 3.6, { align: i ? "right" : "left" });
    pdf.setFont("helvetica", "normal").setFontSize(9.5);
    y += 6.5 + more;
  };
  if (y > bottom - 24) {
    pdf.addPage();
    y = 20;
  }
  pdf.setFont("helvetica", "bold").setFontSize(11).text(title, left, y);
  y += 6.5;
  captions();
  for (const [name, ...amounts] of rows) {
    const named = pdf.splitTextToSize(name, names), below = (named.length - 1) * 4;
    if (y + below > bottom) {
      pdf.addPage();
      y = 20;
      captions();
    }
    for (const [n, text] of named.entries()) pdf.text(text, left + 1, y + n * 4);
    for (const [i, text] of amounts.entries()) pdf.text(text, at(i + 1), y, { align: "right" });
    y += below;
    pdf.setDrawColor(220).setLineWidth(0.1).line(left, y + 1.6, right, y + 1.6).setDrawColor(0);
    y += 5.6;
  }
  if (note) {
    pdf.setFontSize(8.5).setTextColor(90).text(note, left, y + 0.5).setTextColor(0);
    y += 5;
  }
  return y + 6;
}

// The page of contents of a year's review package (year-package.js): its folders with what each holds, what the files in
// them are, and the expenses without a document. Every text comes in the report's language.
// report: { title, subtitle, organization, logo, folders: table, files: { title, lines: [[name, text]] }, notes,
// missing: table[] }, each table as namedAmounts takes it.
export function packageContents(report, opts = {}) {
  return inLanguage(opts.language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    let y = namedAmounts(pdf, reportHead(pdf, report), report.folders);
    // Lines at x, beside a name where there is one; they stay together.
    const lines = (text, x, name) => {
      const parts = pdf.splitTextToSize(text, right - x);
      if (y + parts.length * 4.5 > bottom) {
        pdf.addPage();
        y = 20;
      }
      if (name) pdf.setFont("helvetica", "bold").text(name, left + 1, y).setFont("helvetica", "normal");
      pdf.text(parts, x, y);
      y += parts.length * 4.5 + 1.5;
    };
    pdf.setFont("helvetica", "normal").setFontSize(9.5);
    for (const note of report.notes) lines(note, left);
    y += 4;
    if (y > bottom - 40) {
      pdf.addPage();
      y = 20;
    }
    pdf.setFont("helvetica", "bold").setFontSize(11).text(report.files.title, left, y).setFont("helvetica", "normal").setFontSize(9.5);
    y += 6.5;
    for (const [name, text] of report.files.lines) lines(text, 75, name);
    y += 5;
    for (const table of report.missing) y = namedAmounts(pdf, y, table);
    pageNumbers(pdf, report.title);
    return pdf.output("blob");
  });
}

const colours = { in: [30, 107, 69], out: [185, 28, 36], last: [32, 36, 43] };
// The report for the general assembly (assembly-report.js): a page to hand out, and the comparison with the years before
// on the next. Every text comes in the report's language; share: how long a group's bar is, of the longest one. plan: what
// the next year plans, with each group's amount in planned and, at the end of the page, what it comes to.
// report: { title, subtitle, organization, logo, tiles: [{ label, text, tone }], sides: [{ side, heading, groups:
// [{ name, amount, share }] }], notes, tables: [{ title, head, rows, note }] }.
export function assemblyReport(report, opts = {}) {
  return inLanguage(opts.language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true })), gap = 4, wide = (right - left - 3 * gap) / 4;
    let y = reportHead(pdf, report);
    for (const [i, { label, text, tone }] of report.tiles.entries()) {
      const x = left + i * (wide + gap);
      pdf.setDrawColor(...(tone === "last" ? colours.last : [200, 203, 209])).setLineWidth(tone === "last" ? 0.6 : 0.2).roundedRect(x, y, wide, 19, 1.5, 1.5);
      pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(90).text(cut(pdf, label, wide - 6), x + 3, y + 7);
      pdf.setFont("helvetica", "bold").setFontSize(13).setTextColor(...(colours[tone] || colours.last)).text(text, x + 3, y + 14.5);
    }
    pdf.setTextColor(0).setDrawColor(0);
    y += 32;
    const { plan } = report, lower = plan ? 4 : 0, box = plan ? 22 : 0;
    const column = (right - left - 12) / 2, most = Math.max(...report.sides.map(({ groups }) => groups.length)), notes = report.notes.flatMap((note) => pdf.setFont("helvetica", "normal").setFontSize(9.5).splitTextToSize(note, right - left));
    // As high as the page allows; what does not fit even then goes on on the next one.
    const step = Math.max(8 + lower, Math.min(13 + lower, (bottom - 4 - notes.length * 5 - box - y - 4) / Math.max(1, most))), fits = (from) => Math.max(1, Math.floor((bottom - from) / step));
    for (let first = 0; first === 0 || first < most; ) {
      const shown = fits(y + 7);
      for (const [i, { side, heading, groups }] of report.sides.entries()) {
        const x = left + i * (column + 12);
        pdf.setFont("helvetica", "bold").setFontSize(12).text(heading, x, y);
        for (const [n, group] of groups.slice(first, first + shown).entries()) {
          const top = y + 8 + n * step, amount = eur(group.amount), high = Math.min(3, step - lower - 5.5), bar = top + 1.8 + lower;
          pdf.setFont("helvetica", "bold").setFontSize(10).text(amount, x + column, top, { align: "right" });
          const room = column - pdf.getTextWidth(amount) - 3;
          pdf.setFont("helvetica", "normal");
          // A long name is set a little smaller before it is shortened.
          for (let size = 10; size > 8 && pdf.getTextWidth(group.name) > room; ) pdf.setFontSize((size -= 0.5));
          pdf.text(cut(pdf, group.name, room), x, top);
          if (plan) pdf.setFontSize(8.5).setTextColor(90).text(cut(pdf, plan.name + ": " + (group.planned == null ? "—" : eur(group.planned)), column), x, top + 4).setTextColor(0);
          pdf.setFillColor(236, 238, 242).roundedRect(x, bar, column, high, high / 2, high / 2, "F");
          const long = group.share * column;
          if (long > 0) pdf.setFillColor(...colours[side]).roundedRect(x, bar, Math.max(long, 0.4), high, Math.min(high, long) / 2, high / 2, "F");
        }
      }
      first += shown;
      if (first < most) {
        pdf.addPage();
        y = 24;
      } else y += 8 + (most - first + shown) * step;
    }
    if (plan) {
      if (y + box > bottom + 4) {
        pdf.addPage();
        y = 24;
      }
      const half = (right - left) / 2;
      pdf.setDrawColor(...colours.last).setLineWidth(0.4).roundedRect(left, y - 3.5, right - left, 16, 1.5, 1.5).setDrawColor(0);
      pdf.setFont("helvetica", "bold").setFontSize(10.5).text(cut(pdf, plan.title, half), left + 3, y + 3);
      pdf.setFont("helvetica", "normal").setFontSize(9).setTextColor(90).text(cut(pdf, plan.text, plan.end == null ? 2 * half - 6 : half + 15), left + 3, y + 8.5);
      if (plan.end != null) {
        pdf.text(plan.label, right - 3, y + 2.5, { align: "right" });
        pdf.setFont("helvetica", "bold").setFontSize(12).setTextColor(...colours.last).text(eur(plan.end), right - 3, y + 8.5, { align: "right" });
      }
      pdf.setTextColor(0);
      y += box;
    }
    if (notes.length) {
      if (y + notes.length * 5 > bottom + 4) {
        pdf.addPage();
        y = 20;
      }
      pdf.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(90).text(notes, left, y).setTextColor(0);
    }
    if (report.tables.length) {
      pdf.addPage();
      y = 24;
      for (const table of report.tables) y = namedAmounts(pdf, y, table);
    }
    pageNumbers(pdf, report.title);
    return pdf.output("blob");
  });
}
