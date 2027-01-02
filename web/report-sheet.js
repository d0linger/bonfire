// The cashbook as an Excel file, in the columns a club's annual report has, what
// a restore takes away in columns of its own (lossSheet), and the report for the
// general assembly with its bookings on a second sheet (assemblySheet).
// The yearly report puts the opening balance above the bookings and the
// totals, the result, the balances and the auditors' lines below them. Its
// sums are formulas, so they follow when something is corrected by hand. Every
// formula carries its result, as a preview on a phone calculates none.
import { strToU8, zipSync } from "fflate";
import { sumOf } from "./booking-rows.js";
import { documentDate, inLanguage, tr } from "./document-text.js";
import { serialDay, XML } from "./exchange.js";
import { pngSize } from "./letter.js";

const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  drawing = "http://schemas.openxmlformats.org/drawingml/2006/";
const declared = (body) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + body);
const links = (list) =>
  declared('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list.map(([type, target], i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + office + "/" + type + '" Target="' + target + '"/>').join("") +
    "</Relationships>");

// Number, date, invoice, subject, expenses, income.
const widths = { A: 6, B: 12, C: 32, D: 37, E: 15, F: 15 };

const line = (side, color) => "<" + side + ' style="thin"><color rgb="FF' + color + '"/></' + side + ">";
const fonts = ['<sz val="11"/>', '<b/><sz val="11"/>', '<b/><sz val="20"/>', '<sz val="11"/><color rgb="FF1E6B45"/>', '<sz val="11"/><color rgb="FFB91C24"/>', '<b/><sz val="14"/>'],
  fills = ["E7E9EC", "DDF0E3"],
  borders = ["", line("bottom", "D9DCE0"), line("top", "80858C") + line("bottom", "80858C"), line("top", "202428"), line("bottom", "202428")];
const euro = 4, day = 164, bold = 1;
// Each kind of cell. The first is the one a cell without a style has.
const styles = {
  plain: {},
  title: { font: 2, vertical: "center" },
  strong: { font: bold },
  euro: { format: euro },
  strongEuro: { font: bold, format: euro },
  head: { font: bold, fill: 1, border: 2 },
  headRight: { font: bold, fill: 1, border: 2, horizontal: "right" },
  number: { border: 1, vertical: "top" },
  date: { border: 1, format: day, vertical: "top", horizontal: "left" },
  text: { border: 1, vertical: "top", wrap: true },
  amount: { border: 1, format: euro, vertical: "top" },
  sum: { font: bold, border: 3 },
  sumEuro: { font: bold, border: 3, format: euro },
  held: { font: bold, fill: 2 },
  heldEuro: { font: bold, fill: 2, format: euro },
  signature: { border: 4 },
  heading: { font: 5, vertical: "center" },
  barIn: { font: 3 },
  barOut: { font: 4 },
  caption: { font: bold, vertical: "center", horizontal: "right" },
};
const styleNames = Object.keys(styles);
function styleSheet(dateFormat) {
  const cell = ({ font = 0, fill = 0, border = 0, format = 0, horizontal, vertical, wrap }) =>
    '<xf numFmtId="' + format + '" fontId="' + font + '" fillId="' + (fill && fill + 1) + '" borderId="' + border + '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment' +
    (horizontal ? ' horizontal="' + horizontal + '"' : "") + (vertical ? ' vertical="' + vertical + '"' : "") + (wrap ? ' wrapText="1"' : "") + "/></xf>";
  return '<styleSheet xmlns="' + main + '"><numFmts count="1"><numFmt numFmtId="' + day + '" formatCode="' + XML(dateFormat) + '"/></numFmts>' +
    '<fonts count="' + fonts.length + '">' + fonts.map((f) => "<font>" + f + '<name val="Calibri"/><family val="2"/></font>').join("") + "</fonts>" +
    '<fills count="' + (fills.length + 2) + '"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    fills.map((f) => '<fill><patternFill patternType="solid"><fgColor rgb="FF' + f + '"/><bgColor indexed="64"/></patternFill></fill>').join("") + "</fills>" +
    '<borders count="' + borders.length + '">' + borders.map((b) => "<border>" + b + "</border>").join("") + "</borders>" +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="' + styleNames.length + '">' + styleNames.map((name) => cell(styles[name])).join("") + "</cellXfs>" +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

// A cell is { style, v, f }: its value, and the formula that yields it.
const text = (v, style = "plain") => ({ style, v: v || null });
const money = (cents, style = "euro") => ({ style, v: cents == null ? null : cents / 100 });
const formula = (f, v, style) => ({ style, f, v });

// Excel's own width of a column in pixels, at its standard font.
const pixels = (letter) => Math.trunc(((256 * widths[letter] + Math.trunc(128 / 7)) / 256) * 7);
const unit = 9525;
// The logo at the right edge of the two amount columns, as high as the rows allow.
function logoDrawing(png, height) {
  const [w, h] = pngSize(png), room = pixels("E") + pixels("F");
  if (!w || !h) return "";
  const scale = Math.min((room - 4) / w, (height - 6) / h, 1), wide = Math.round(w * scale), high = Math.round(h * scale);
  const from = room - wide, within = from >= pixels("E") ? from - pixels("E") : from;
  const size = 'cx="' + wide * unit + '" cy="' + high * unit + '"';
  return '<xdr:wsDr xmlns:xdr="' + drawing + 'spreadsheetDrawing" xmlns:a="' + drawing + 'main" xmlns:r="' + office + '"><xdr:oneCellAnchor><xdr:from><xdr:col>' +
    (from >= pixels("E") ? 5 : 4) + "</xdr:col><xdr:colOff>" + within * unit + "</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>" + 3 * unit + "</xdr:rowOff></xdr:from><xdr:ext " + size +
    '/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ' +
    size + '/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>';
}

// No sheet name holds these characters, more than 31 of them or an apostrophe at its ends.
const sheetName = (title) => title.replace(/[:\\/?*[\]]/g, "-").slice(0, 31).replace(/^'+|'+$/g, "").trim() || "1";
const quotedName = (name) => "'" + name.replaceAll("'", "''") + "'!";

// Sheets as a file. rows: { cells: { A: cell, … }, height }. head: the number of
// the row with the captions, which every printed page repeats. columns: how wide
// each is; more than the report's lie across the paper.
function file(sheets, language) {
  const strings = new Map(), names = sheets.map(({ title }) => sheetName(title)), pictures = sheets.map(({ logo, rows }) => logo && logoDrawing(logo, ((rows[0].height + rows[1].height) * 4) / 3));
  const shared = (value) => {
    if (!strings.has(value)) strings.set(value, strings.size);
    return strings.get(value);
  };
  const cell = ({ style, v, f }, at) => {
    const open = '<c r="' + at + '" s="' + styleNames.indexOf(style) + '"';
    if (f) return open + (typeof v === "string" ? ' t="str"' : "") + "><f>" + XML(f) + "</f><v>" + XML(v) + "</v></c>";
    if (v == null) return open + "/>";
    return typeof v === "string" ? open + ' t="s"><v>' + shared(v) + "</v></c>" : open + "><v>" + v + "</v></c>";
  };
  const sheet = ({ title, rows, head, frozen, columns = widths }, i) => {
    const letters = Object.keys(columns);
    const body = rows.map(({ cells, height }, n) =>
      '<row r="' + (n + 1) + '"' + (height ? ' ht="' + height + '" customHeight="1"' : "") + ">" +
      letters.filter((letter) => cells[letter]).map((letter) => cell(cells[letter], letter + (n + 1))).join("") + "</row>").join("");
    return declared('<worksheet xmlns="' + main + '" xmlns:r="' + office + '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:' + letters.at(-1) + rows.length + '"/><sheetViews><sheetView ' + (i ? "" : 'tabSelected="1" ') + 'workbookViewId="0">' +
      (frozen ? '<pane ySplit="' + head + '" topLeftCell="A' + (head + 1) + '" activePane="bottomLeft" state="frozen"/>' : "") + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>' +
      letters.map((letter, n) => '<col min="' + (n + 1) + '" max="' + (n + 1) + '" width="' + columns[letter] + '" customWidth="1"/>').join("") + "</cols><sheetData>" + body + "</sheetData>" +
      '<pageMargins left="0.6" right="0.4" top="0.6" bottom="0.7" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="' + (letters.length > 6 ? "landscape" : "portrait") + '" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>' +
      XML("&R" + title.slice(0, 100).replaceAll("&", "&&") + " · " + tr("Page") + " &P / &N") + "</oddFooter></headerFooter>" + (pictures[i] ? '<drawing r:id="rId1"/>' : "") + "</worksheet>");
  };
  const parts = sheets.map((_, i) => "worksheets/sheet" + (i + 1)), pictured = pictures.some(Boolean);
  const repeated = sheets.map(({ head }, i) => (head ? '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">' + XML(quotedName(names[i]) + "$" + head + ":$" + head) + "</definedName>" : "")).join("");
  const files = {
    "[Content_Types].xml": declared('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      (pictured ? '<Default Extension="png" ContentType="image/png"/>' : "") +
      [["workbook", "sheet.main"], ...parts.map((part) => [part, "worksheet"]), ["styles", "styles"], ["sharedStrings", "sharedStrings"]]
        .map(([part, type]) => '<Override PartName="/xl/' + part + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' + type + '+xml"/>').join("") +
      pictures.map((picture, i) => (picture ? '<Override PartName="/xl/drawings/drawing' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : "")).join("") + "</Types>"),
    "_rels/.rels": links([["officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": declared('<workbook xmlns="' + main + '" xmlns:r="' + office + '"><bookViews><workbookView/></bookViews><sheets>' + names.map((name, i) => '<sheet name="' + XML(name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets>" +
      (repeated ? "<definedNames>" + repeated + "</definedNames>" : "") + "</workbook>"),
    "xl/_rels/workbook.xml.rels": links([...parts.map((part) => ["worksheet", part + ".xml"]), ["styles", "styles.xml"], ["sharedStrings", "sharedStrings.xml"]]),
    "xl/styles.xml": declared(styleSheet(language === "de" ? "dd\\.mm\\.yyyy" : "yyyy\\-mm\\-dd")),
    ...Object.fromEntries(sheets.map((each, i) => ["xl/" + parts[i] + ".xml", sheet(each, i)])),
    "xl/sharedStrings.xml": declared('<sst xmlns="' + main + '" uniqueCount="' + strings.size + '">' + [...strings.keys()].map((value) => "<si><t>" + XML(value) + "</t></si>").join("") + "</sst>"),
    ...Object.assign({}, ...pictures.map((picture, i) => (picture ? {
      ["xl/worksheets/_rels/sheet" + (i + 1) + ".xml.rels"]: links([["drawing", "../drawings/drawing" + (i + 1) + ".xml"]]),
      ["xl/drawings/drawing" + (i + 1) + ".xml"]: declared(picture),
      ["xl/drawings/_rels/drawing" + (i + 1) + ".xml.rels"]: links([["image", "../media/image" + (i + 1) + ".png"]]),
      ["xl/media/image" + (i + 1) + ".png"]: Uint8Array.from(atob(sheets[i].logo), (c) => c.charCodeAt(0)),
    } : {}))),
  };
  return new Blob([zipSync(files)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// The rows of a sheet under way: put() adds one and says which number it has.
function writing() {
  const rows = [];
  return { rows, put: (cells = {}, height = 0) => rows.push({ cells, height }) };
}
// The captions, the bookings and their totals.
function bookings(put, lines) {
  const captions = { A: ["No.", "headRight"], B: ["Date", "head"], C: ["Invoice", "head"], D: ["Subject", "head"], E: ["Expenses", "headRight"], F: ["Income", "headRight"] };
  const head = put(Object.fromEntries(Object.entries(captions).map(([letter, [caption, style]]) => [letter, text(tr(caption), style)])), 18);
  for (const one of lines)
    put({
      A: { style: "number", v: one.number }, B: { style: "date", v: serialDay(one.date) },
      C: text(one.partner, "text"), D: text(one.text, "text"), E: money(one.out, "amount"), F: money(one.in, "amount"),
    });
  // Without a booking there is nothing to add up.
  const total = (letter, cents) =>
    lines.length ? formula("SUM(" + letter + (head + 1) + ":" + letter + (head + lines.length) + ")", cents / 100, "sumEuro") : money(0, "sumEuro");
  return { head, totals: put({
    A: text("", "sum"), B: text(tr("Total"), "sum"), C: text("", "sum"), D: text("", "sum"),
    E: total("E", sumOf(lines, "out")), F: total("F", sumOf(lines, "in")),
  }, 18) };
}

// lines: as reportLines gives them. title names the file's sheet.
export function bookingSheet({ title, lines }, { language } = {}) {
  return inLanguage(language, () => {
    const { rows, put } = writing(), { head } = bookings(put, lines);
    return file([{ title, rows, head, frozen: true }], language);
  });
}

// What a restore takes away (restore-losses.js), with all it takes to enter it again.
const lossColumns = [
  { key: "state", caption: "After the restore", width: 20 }, { key: "workspace", caption: "Workspace", width: 26 },
  { key: "date", caption: "Date", width: 12, style: "date" }, { key: "type", caption: "Type", width: 20 },
  { key: "text", caption: "Description", width: 36 }, { key: "amount", caption: "Amount", width: 14, style: "amount" },
  { key: "method", caption: "Payment method", width: 14 }, { key: "account", caption: "Account", width: 20 },
  { key: "to", caption: "Destination", width: 20 }, { key: "wallet", caption: "Wallet", width: 18 }, { key: "bar", caption: "Bar", width: 16 },
  { key: "category", caption: "Category", width: 20 }, { key: "contact", caption: "Contact", width: 26 }, { key: "note", caption: "Note", width: 32 },
  { key: "documents", caption: "Attached documents", width: 9, style: "number" },
].map((column, i) => ({ letter: String.fromCharCode(65 + i), style: "text", ...column }));
// lines: each with a value for some of these columns, its amount in cents.
export function lossSheet({ title, lines }, { language } = {}) {
  return inLanguage(language, () => {
    const { rows, put } = writing(), row = (cell) => Object.fromEntries(lossColumns.map((column) => [column.letter, cell(column)]));
    const head = put(row(({ caption, style }) => text(tr(caption), style === "amount" || style === "number" ? "headRight" : "head")), 18);
    for (const one of lines)
      put(row(({ key, style }) =>
        style === "date" ? { style, v: serialDay(one.date) } : style === "amount" ? money(one.amount, style) : text(one[key], style)));
    return file([{ title, rows, head, frozen: true, columns: Object.fromEntries(lossColumns.map(({ letter, width }) => [letter, width])) }], language);
  });
}

// report: { title, organization, logo, starts, asOf, opening, lines,
// accounts: [{ label, opening, current }], audit: { names, place, date } };
// amounts in cents, null for one that is not known. A balance not known stays
// empty: once it is typed into the sheet, the sums below it follow.
export function yearlyReport(report, { language } = {}) {
  return inLanguage(language, () => {
    const { rows, put } = writing(), { accounts, lines, opening } = report;
    const standing = (on) => tr("Cash balance on") + " " + documentDate(on);
    // The amounts of the accounts are the rows from a number on.
    const range = (from) => "F" + from + ":F" + (from + accounts.length - 1);
    // A sum stays empty while something it needs is, now or once it is cleared
    // in the file: the opening balance, or the balance of an account.
    const known = (amount) => (amount == null ? "" : amount / 100), unless = (missing, sum) => "IF(" + missing + ',"",' + sum + ")";
    put({ A: text(report.title, "title") }, report.logo ? 46 : 33);
    put({ A: text(report.organization) }, 18);

    const opened = rows.length + 1, stated = accounts.filter((a) => a.opening != null);
    for (const a of accounts) put({ C: text(a.label), F: money(a.opening) });
    // The accounts add up to what the cashbook opened with, or the sheet says only that.
    const adds = stated.length && stated.reduce((n, a) => n + a.opening, 0) === opening;
    const start = put({ C: text(standing(report.starts), "strong"), F: adds ? formula(unless("COUNT(" + range(opened) + ")=0", "SUM(" + range(opened) + ")"), opening / 100, "strongEuro") : money(opening, "strongEuro") });
    put();

    const { head, totals } = bookings(put, lines);
    put();
    const cents = sumOf(lines, "in") - sumOf(lines, "out"), named = rows.length + 1;
    const result = put({
      B: formula("IF(F" + named + '<0,"' + tr("Loss") + '","' + tr("Profit") + '")', tr(cents < 0 ? "Loss" : "Profit"), "strong"),
      F: formula("ROUND(F" + totals + "-E" + totals + ",2)", cents / 100, "strongEuro"),
    });
    put();

    const book = opening == null ? null : opening + cents;
    const booked = (style) => formula(unless("F" + start + '=""', "ROUND(F" + start + "+F" + result + ",2)"), known(book), style);
    const green = (amount) => ({ A: text("", "held"), B: text("", "held"), C: text(standing(report.asOf), "held"), D: text("", "held"), E: text("", "held"), F: amount });
    if (!accounts.length) put(green(booked("heldEuro")), 18);
    else {
      const from = rows.length + 1, held = accounts.every((a) => a.current != null) ? accounts.reduce((n, a) => n + a.current, 0) : null;
      for (const a of accounts) put({ C: text(a.label), F: money(a.current) });
      const total = put(green(formula(unless("COUNTBLANK(" + range(from) + ")>0", "SUM(" + range(from) + ")"), known(held), "heldEuro")), 18);
      const books = put({ C: text(tr("Book balance")), F: booked("euro") });
      put({ C: text(tr("Difference to the book balance")), F: formula(unless("OR(F" + total + '="",F' + books + '="")', "ROUND(F" + total + "-F" + books + ",2)"), known(held == null || book == null ? null : held - book), "euro") });
    }

    put();
    put({ A: text(tr("Cash audited and found in order:"), "strong") });
    put({ A: text([report.audit.place, documentDate(report.audit.date)].filter(Boolean).join(", ")) });
    const [first, second] = report.audit.names;
    put({ C: text("", "signature"), E: text("", "signature"), F: text("", "signature") }, 45);
    put({ C: text(first || tr("Cash auditor")), E: text(second || tr("Cash auditor")) });
    return file([{ title: report.title, rows, head, logo: report.logo }], language);
  });
}

// The report for the general assembly (assembly-report.js) with its bookings on a second sheet. Every sum is a formula over
// them: a booking given another group there moves its amount here. Bars of blocks show in every program. What the next
// year plans stands beside each group, and adds up below them.
// report: as for the PDF (assemblyReport), and { opening, bookings: [{ number, date, partner, text, side, amount, group }] }.
export function assemblySheet(report, { language } = {}) {
  return inLanguage(language, () => {
    const { rows, put } = writing(), { bookings: list, sides, plan } = report, second = tr("Bookings"), long = 40, bar = plan ? "D" : "C";
    const column = { in: "G", out: "F" }, source = (letter) => quotedName(sheetName(second)) + "$" + letter + "$2:$" + letter + "$" + (list.length + 1);
    const added = (groups) => groups.reduce((n, { amount }) => n + amount, 0), [income, spent] = sides.map(({ groups }) => added(groups));
    // A bar is as long as the block signs in it: euros of the largest group, on one scale for both sides.
    const most = Math.max(100, ...sides.flatMap(({ groups }) => groups.map(({ amount }) => amount)));
    put({ A: text(report.title, "title") }, 33);
    put({ A: text([report.organization, report.subtitle].filter(Boolean).join(" · ")) }, 18);
    put();
    // The four figures add up the bookings. The groups follow below: each side its heading, one row for each, and a row
    // that stays empty until a booking is given a group that is not listed.
    const top = rows.length + 1, from = {};
    let next = top + 4;
    for (const { side, groups } of sides) {
      from[side] = next + 2;
      next = from[side] + groups.length;
    }
    const sum = ({ side, groups }) => (list.length ? formula("SUM(" + source(column[side]) + ")", added(groups) / 100, "euro") : money(0));
    put({ A: text(report.tiles[0].label), B: money(report.opening) });
    for (const [i, one] of sides.entries()) put({ A: text(report.tiles[i + 1].label), B: sum(one) });
    put({
      A: text(report.tiles[3].label, "held"),
      B: formula("IF(B" + top + '="","",ROUND(B' + top + "+B" + (top + 1) + "-B" + (top + 2) + ",2))", report.opening == null ? "" : (report.opening + income - spent) / 100, "heldEuro"),
    }, 18);
    const largest = "MAX(1,B" + from.in + ":B" + (next - 1) + ")";
    put();
    for (const [i, { side, heading, groups }] of sides.entries()) {
      put({ A: text(heading, "heading"), C: plan ? text(plan.name, "caption") : undefined }, 24);
      for (const { name, amount, planned } of groups) {
        const row = rows.length + 1;
        put({
          // "=" would count "Projekt" and "projekt" as one group.
          A: text(name), B: formula("SUMPRODUCT(--EXACT(" + source("E") + ",A" + row + ")," + source(column[side]) + ")", amount / 100, "euro"),
          C: plan ? money(planned) : undefined,
          [bar]: formula('REPT("█",ROUND(MAX(0,B' + row + ")/" + largest + "*" + long + ",0))", "█".repeat(Math.round((Math.max(0, amount) / most) * long)), side === "in" ? "barIn" : "barOut"),
        });
      }
      const unlisted = groups.length && "ROUND(B" + (top + 1 + i) + "-SUM(B" + from[side] + ":B" + rows.length + "),2)";
      put(unlisted ? { A: formula("IF(" + unlisted + '=0,"","' + tr("Not in these groups") + '")', "", "plain"), B: formula("IF(" + unlisted + '=0,"",' + unlisted + ")", "", "euro") } : {});
    }
    if (plan) {
      const first = rows.length + 2, total = ({ side, groups }) => groups.length ? formula("SUM(C" + from[side] + ":C" + (from[side] + groups.length - 1) + ")", groups.reduce((n, { planned }) => n + (planned || 0), 0) / 100, "euro") : money(0);
      put({ A: text(plan.title, "heading") }, 24);
      // It goes on from the balance above, unless the next year began with another one.
      const held = report.opening == null ? null : report.opening + income - spent;
      put({ A: text(plan.begins), B: plan.start != null && plan.start === held ? formula("B" + (top + 3), held / 100, "euro") : money(plan.start) });
      for (const [i, one] of sides.entries()) put({ A: text(report.tiles[i + 1].label), B: total(one) });
      put({
        A: text(plan.label, "held"),
        B: formula("IF(B" + first + '="","",ROUND(B' + first + "+B" + (first + 1) + "-B" + (first + 2) + ",2))", plan.end == null ? "" : plan.end / 100, "heldEuro"),
      }, 18);
      put();
    }
    for (const [i, note] of report.notes.entries()) {
      if (i) put();
      put({ A: text(note) });
    }
    const booked = writing(), captions = { A: ["No.", "headRight"], B: ["Date", "head"], C: ["Invoice", "head"], D: ["Subject", "head"], E: ["Group", "head"], F: ["Expenses", "headRight"], G: ["Income", "headRight"] };
    booked.put(Object.fromEntries(Object.entries(captions).map(([letter, [caption, style]]) => [letter, text(tr(caption), style)])), 18);
    for (const one of list)
      booked.put({
        A: { style: "number", v: one.number }, B: { style: "date", v: serialDay(one.date) }, C: text(one.partner, "text"), D: text(one.text, "text"), E: text(one.group, "text"),
        F: money(one.side === "out" ? one.amount : null, "amount"), G: money(one.side === "in" ? one.amount : null, "amount"),
      });
    return file([
      { title: report.title, rows, columns: plan ? { A: 44, B: 15, C: 15, D: 44 } : { A: 44, B: 15, C: 44 } },
      { title: second, rows: booked.rows, head: 1, frozen: true, columns: { A: 6, B: 12, C: 30, D: 40, E: 34, F: 14, G: 14 } },
    ], language);
  });
}
