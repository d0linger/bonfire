// Every sheet an event needs on paper, in one PDF: who got which wallet, a
// count sheet for each of them, the prices, and lines for income and expenses
// should the network fail. Each page says when it was printed, since a later
// change is not on it.
import { jsPDF } from "jspdf";
import { denom, eur, floatSuggestion, today } from "./domain.js";
import { documentDate, inLanguage, tr } from "./document-text.js";
import { folderWallets } from "./documents.js";
import { tablesFor } from "./layouts.js";
import { standardFontText } from "./pdf-text.js";

const left = 15,
  right = 195,
  bottom = 281;
// From one line of a wrapped cell to the next.
const step = 4.2;
// An amount under a heading that names the currency.
const figure = (cents) => (cents == null ? "" : eur(cents).replace(/^€\s*/, ""));

// What is known of a wallet before the event: the change money it starts with,
// as counted, else as planned, else as the wallet list suggests it.
function walletFacts(wallet, rows) {
  const first = (kind) => rows.find((r) => r.Kind === kind && r.Data.Phase === "Anfang" && r.Data.Wallet === wallet.ID)?.Data;
  const opening = first("count"),
    planned = first("plan") || floatSuggestion(wallet.Data.Fields);
  return {
    name: wallet.Data.Label,
    bar: rows.find((r) => r.Kind === "bar" && r.ID === wallet.Data.Bar)?.Data.Label || "",
    cents: opening?.Amount ?? planned?.Amount ?? null,
    planned: planned?.Pieces || null,
    opening,
  };
}

// The lines of a text this wide; one with too many of them ends early.
function linesOf(pdf, text, width, most) {
  const lines = pdf.splitTextToSize(String(text), width);
  return lines.length > most ? [...lines.slice(0, most - 1), "…"] : lines;
}

// The top of a page: the event, who holds it, what the sheet is for and the days,
// each in four lines at most, which leaves a count sheet room for its table.
function heading(pdf, about, title, notes = []) {
  let y = 14;
  pdf.addPage();
  for (const [text, size, bold] of [[about.event, 9], [about.organization, 10], [title, 16, true], [about.days, 10], ...notes.map((note) => [note, 10])]) {
    pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(size);
    for (const line of linesOf(pdf, text, right - left, 4)) pdf.text(line, left, (y += size * 0.4 + 1.4));
  }
  return y + 5;
}

// A row as it will be drawn: the lines of each cell in its column, and as high as
// asked or as its longest cell needs. A note as long as a page ends early, and a
// title sooner. columns: [width, title, whether its figures stand at the right].
function measured(pdf, columns, cells, height, bold = false) {
  pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(10);
  const lines = cells.map((text, i) => linesOf(pdf, text, columns[i][0] - 4, bold ? 4 : 24));
  return { lines, tall: Math.max(height, step * Math.max(...lines.map((cell) => cell.length)) + 3) };
}

// One ruled row.
function row(pdf, y, columns, cells, height, bold = false) {
  const { lines, tall } = measured(pdf, columns, cells, height, bold);
  pdf.setLineWidth(0.2);
  let x = left;
  for (const [i, [width, , atRight]] of columns.entries()) {
    pdf.rect(x, y, width, tall);
    // The lines stand in the middle of the row's height.
    const first = y + tall / 2 - ((lines[i].length - 1) * step) / 2 + 1.25;
    for (const [n, line] of lines[i].entries()) pdf.text(line, atRight ? x + width - 2 : x + 2, first + n * step, { align: atRight ? "right" : "left" });
    x += width;
  }
  return y + tall;
}

// A table from y on, where 0 asks for a new page. A new page begins with again() and
// shows the head once more, which never stands alone at the end of one.
function table(pdf, y, columns, rows, height, again) {
  const titles = columns.map(([, title]) => title), headTall = measured(pdf, columns, titles, height, true).tall;
  let headed = false;
  for (const cells of rows) {
    if (!y || y + (headed ? 0 : headTall) + measured(pdf, columns, cells, height).tall > bottom) {
      y = again();
      headed = false;
    }
    if (!headed) y = row(pdf, y, columns, titles, height, true);
    headed = true;
    y = row(pdf, y, columns, cells, height);
  }
  return y;
}

function issueList(pdf, about, wallets) {
  const start = () => heading(pdf, about, tr("Wallet issue list"));
  const columns = [[40, tr("Wallet")], [28, tr("Amount") + " €", true], [40, tr("Issued to")], [36, tr("Signature")], [36, tr("Returned, signature")]];
  let y = table(pdf, 0, columns, wallets.map((w) => [w.name, figure(w.cents), "", "", ""]), 12, start);
  if (y + 12 > bottom) y = start();
  // Where a wallet's amount is still open, so is the sum.
  const sum = wallets.every((w) => w.cents != null) ? wallets.reduce((n, w) => n + w.cents, 0) : null;
  row(pdf, y, [columns[0], columns[1], [112]], [tr("Total"), figure(sum), tr(wallets.length === 1 ? "1 wallet" : wallets.length + " wallets")], 12, true);
}

// A line to write on, after its label.
function writtenLine(pdf, x, y, label, end) {
  pdf.setFont("helvetica", "normal").setFontSize(9).text(label, x, y);
  pdf.setLineWidth(0.2).line(x + 24, y + 0.8, end, y + 0.8);
}

// One wallet on one page, with every figure the count form asks for: how many
// of each denomination at the start and at the end, the totals, day and names.
function countSheet(pdf, about, wallet) {
  const { planned, opening } = wallet;
  let y = heading(pdf, about, tr("Cash count sheet") + " " + wallet.name, [
    [wallet.bar && tr("Bar") + ": " + wallet.bar, tr("Change float") + ": " + (wallet.cents == null ? "______________" : eur(wallet.cents))].filter(Boolean).join(" · "),
  ]);
  // As high as the page allows, which a long name makes less.
  const height = Math.min(10, (bottom - y - 44) / 16);
  const wide = planned ? [28, 24, 28, 36, 28, 36] : [34, 0, 33, 40, 33, 40];
  const columns = [
    [wide[0], tr("Denomination") + " €", true],
    [wide[1], tr("Planned"), true],
    [wide[2], tr("Start: pieces"), true],
    [wide[3], tr("Start: €"), true],
    [wide[4], tr("End: pieces"), true],
    [wide[5], tr("End: €"), true],
  ].filter(([width]) => width);
  const cells = (label, plan, pieces, value) => [label, ...(planned ? [plan] : []), pieces, value, "", ""];
  y = row(pdf, y, columns, columns.map(([, title]) => title), height, true);
  for (const c of denom) {
    const counted = opening?.Pieces ? opening.Pieces[c] || 0 : null;
    y = row(pdf, y, columns, cells(figure(c), planned?.[c] || "", counted ?? "", counted == null ? "" : figure(counted * c)), height);
  }
  y = row(pdf, y, columns, cells(tr("Total"), "", "", figure(opening?.Amount)), height, true) + 9;
  for (const [x, end, title] of [[left, 100, "Opening count"], [110, right, "Closing count"]]) {
    pdf.setFont("helvetica", "bold").setFontSize(10).text(tr(title), x, y);
    for (const [i, label] of ["Date, time", "Counted by", "Checked by"].entries()) writtenLine(pdf, x, y + 8 + i * 8, tr(label), end);
  }
  writtenLine(pdf, left, y + 32, tr("Note"), right);
}

// The approved prices for those who sell, by category.
function priceList(pdf, about, rows) {
  const start = () => heading(pdf, about, tr("Price list"));
  const { blocks, footnote } = tablesFor(5, { event: about.event, width: 210, note: "" }, rows, "", {});
  let y = 0;
  for (const { headers, rows: prices } of blocks) {
    const columns = [[112, headers[0]], [38, headers[1]], [30, headers[2] + " €", true]];
    y = table(pdf, y, columns, prices.map(([item, unit, price]) => [item, unit, price.replace(/^€\s*/, "")]), 8, start) + 6;
  }
  if (footnote && y) pdf.setFont("helvetica", "normal").setFontSize(9).text(footnote, left, y - 2);
}

// A page of numbered empty lines each for income and expenses, with what their
// forms ask for.
function blankForms(pdf, about) {
  for (const [title, party, ...hints] of [
    ["Income", "Payer"],
    ["Expenses", "Invoice issuer", "Write the number of the line on the receipt."],
  ]) {
    const y = heading(pdf, about, tr(title), [[tr("Should BONFIRE be out of reach: note it here and enter it later."), ...hints.map(tr)].join(" ")]);
    const columns = [[10, tr("No."), true], [21, tr("Date")], [43, tr("What for")], [36, tr(party)], [26, tr("Wallet")], [20, tr("Method")], [24, tr("Amount") + " €", true]];
    const lines = Math.floor((bottom - y) / 10) - 2;
    const end = table(pdf, y, columns, Array.from({ length: lines }, (_, i) => [i + 1, "", "", "", "", "", ""]), 10);
    row(pdf, end, [[156], columns[6]], [tr("Total"), ""], 10, true);
  }
}

// facts: { event, organization, starts, ends, rows, release, at }; wanted: the
// sheets to print, by id. Answers how many pages each sheet has, wanted or
// not, and the PDF of those wanted, null for none.
export function eventFolder(facts, wanted, language) {
  return inLanguage(language, () => {
    const { rows, starts, ends, at = new Date() } = facts;
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    pdf.setProperties({ title: tr("Event folder") }).setDrawColor(60);
    const about = {
      event: facts.event,
      organization: facts.organization || tr("Fire brigade"),
      days: [...new Set([starts, ends].filter(Boolean))].map((day) => documentDate(day)).join(" – "),
    };
    const wallets = folderWallets(rows).map((w) => walletFacts(w, rows));
    const pages = {},
      // A new document begins with an empty page.
      spare = [1];
    for (const [id, draw] of [
      ["issue", () => wallets.length && issueList(pdf, about, wallets)],
      ["counts", () => wallets.forEach((w) => countSheet(pdf, about, w))],
      ["prices", () => priceList(pdf, about, rows)],
      ["forms", () => blankForms(pdf, about)],
    ]) {
      const before = pdf.getNumberOfPages();
      draw();
      pages[id] = pdf.getNumberOfPages() - before;
      if (!wanted.includes(id)) for (let n = 1; n <= pages[id]; n++) spare.push(before + n);
    }
    const count = pdf.getNumberOfPages() - spare.length;
    if (!count) return { pages, pdf: null };
    for (const n of spare.reverse()) pdf.deletePage(n);
    const time = new Intl.DateTimeFormat("de-AT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Vienna" }).format(at);
    const printed = [tr("Printed") + " " + documentDate(today(at)) + ", " + time, "BONFIRE" + (facts.release ? " " + facts.release : "")].join(" · ");
    for (let n = 1; n <= count; n++) {
      pdf.setPage(n);
      pdf.setFont("helvetica", "normal").setFontSize(8);
      pdf.text(printed, left, 289).text(tr("Page " + n + " of " + count), right, 289, { align: "right" });
    }
    return { pages, pdf: pdf.output("blob") };
  });
}
