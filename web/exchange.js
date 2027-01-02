// @ts-check
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { closure, zeroStart } from "./context.js";
import { types, cents, financialLabel, outgoing, summary } from "./domain.js";
import { documentDate, inLanguage, interfaceLanguage, tr } from "./document-text.js";
import { evidenceMime, evidenceName } from "./evidence.js";
// XML 1.0 has no place for these characters, not even escaped: a file with one
// does not open. A text pasted from elsewhere may hold them, so they are left out.
// eslint-disable-next-line no-control-regex
const forbidden = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export const xmlText = (s) => String(s ?? "").replace(forbidden, "");
export const XML = (s) =>
  xmlText(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
const ct = "http://schemas.openxmlformats.org/package/2006/content-types",
  rel = "http://schemas.openxmlformats.org/package/2006/relationships",
  doc = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  ss = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const columns = ["Date", "Type", "Description", "Amount_Cents", "Account", "Destination", "Category", "Reference", "FormatVersion"];
const legacyColumns = [
  "Datum",
  "Art",
  "Bezeichnung",
  "Betrag_Cent",
  "Konto",
  "Ziel",
  "Kategorie",
  "Bezug",
  "Formatversion",
];
function table(rows, version = "1") {
  return [
    columns,
    ...rows
      .filter((r) => r.Data.Amount != null && r.Kind !== "wallet-link")
      .map(({ Kind, Data: d }) => [
        d.Date,
        Kind,
        d.Label,
        String(d.Amount),
        d.Account || "",
        d.To || "",
        d.Category || "",
        d.Reference || "",
        version,
      ]),
  ];
}
// Spreadsheets skip leading whitespace before a formula, so a guard on the
// first character alone is not enough. The import strips the same prefix.
const formulaLike = /^(['=+@\-\t\r\n]|\s+[=+@-])/;
export const guarded = (text) => (formulaLike.test(text) ? "'" : "") + text;
// Cents as a plain German number, for a file or a cell: -1234,50.
export const decimal = (cents) =>
  (cents < 0 ? "-" : "") + Math.floor(Math.abs(cents) / 100) + "," + String(Math.abs(cents) % 100).padStart(2, "0");
export function csv(rows) {
  const safe = (s) =>
    '"' + guarded(s).replaceAll('"', '""') + '"';
  return new Blob(
    [
      "\ufeff" +
        table(rows, "2")
          .map((r) => r.map(safe).join(";"))
          .join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8" },
  );
}
// The journal as a treasurer reads it: German columns, the bookings numbered
// as in the reviewer's sheet and their amounts in euros with a sign. The
// technical CSV stays the one that can be imported again.
// What stands in for the receipt of a booking, in words (own-receipt.js).
const standingIn = ({ Proof, Reason }) => tr(Proof === "own" ? "Substitute receipt" : "No receipt needed") + ": " + Reason;
export function readableJournal(rows, all = rows) {
  // Text that a spreadsheet would read as a formula is guarded; the amount is
  // written here from digits alone and keeps its minus sign.
  const safe = (s, i) => '"' + (i === 5 ? s : guarded(String(s))).replaceAll('"', '""') + '"';
  // The sign says which way the money went: an outgoing booking, or a
  // negative amount such as a correction, is written with a minus.
  const amount = (r) => decimal(outgoing(r) ? -r.Data.Amount : r.Data.Amount);
  const lines = journalNumbers(rows, all).map(({ row: r, number }) => [
    String(number),
    r.Data.Date ? r.Data.Date.split("-").reverse().join(".") : "",
    inLanguage("de", () => tr(types[r.Kind] || r.Kind)),
    r.Data.Label || "",
    r.Data.Method ? inLanguage("de", () => tr(financialLabel(r.Data.Method))) : "",
    amount(r),
    r.Data.Reference || r.Data.Fields?.receipt || (r.Own ? inLanguage("de", () => standingIn(r.Own)) : ""),
  ]);
  return new Blob(
    ["\ufeff" + [["Nr.", "Datum", "Vorgang", "Bezeichnung", "Zahlungsweg", "Betrag in EUR", "Beleg"], ...lines].map((l) => l.map(safe).join(";")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
}
// The package names its reports in German; the application asks for them by
// their technical names.
const packagedReports = { "Review-report": "Prüfbericht", "Document-register": "Belegverzeichnis" };
const packagedName = (name) => name.replace(/^(Review-report|Document-register)(?=\.)/, (stem) => packagedReports[stem]);
// The bookings with an amount in date order, numbered from 1. The reviewer's
// sheet lists them so, and the review package names each file after the
// number of the booking it belongs to. Bookings of a period keep the numbers
// they have among all bookings of the workspace, so each number names one booking.
export function journalNumbers(rows, all = rows) {
  const chosen = all === rows ? null : new Set(rows.map((r) => r.ID));
  return all
    .filter((r) => r.Data.Amount != null && r.Kind !== "wallet-link")
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) =>
      (a.Data.Date || "").localeCompare(b.Data.Date || "") ||
      (Number(a.Data.PostingOrder) || 0) - (Number(b.Data.PostingOrder) || 0) || i - j)
    .map(([row], i) => ({ row, number: i + 1 }))
    .filter(({ row }) => !chosen || chosen.has(row.ID));
}
export const serialDay = (day) => {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || "");
  return d ? (Date.UTC(+d[1], +d[2] - 1, +d[3]) - Date.UTC(1899, 11, 30)) / 86400000 : null;
};
const column = (j) => String.fromCharCode(65 + j);
// The journal as a reviewer reads it: euros, the interface's terms, names
// instead of identifiers, in date order, with the totals below. The machine
// sheet "Journal" stays as it was, so an export can still be imported.
function reviewerSheet(rows, names) {
  const label = (id) => (id ? names.definitions.get(id)?.Data.Label ?? id : "");
  const documents = new Map();
  for (const r of rows)
    if (r.Kind === "attachment" && r.Data.Reference)
      documents.set(r.Data.Reference, [...(documents.get(r.Data.Reference) || []), r.Data.Filename || r.Data.Label]);
  const headers = ["No.", "Date", "Type", "Description", "Income in EUR", "Expense in EUR", "Not in the totals in EUR",
    "Payment method", "Account", "Destination", "Wallet", "Bar", "Event", "Category", "Note", "Attached documents"].map(tr);
  const text = (v, style = 0) => (v === "" || v == null ? null : { t: "s", v: String(v), style });
  const number = (v, style) => (v == null ? null : { t: "n", v, style });
  const lines = journalNumbers(rows, names.numbering).map(({ row: r, number: n }) => {
    const effect = summary([r]), counted = effect.receipts !== 0 || effect.paid !== 0;
    const euros = r.Data.Amount / 100;
    return [
      number(n, 0), number(serialDay(r.Data.Date), 1) || text(r.Data.Date), text(tr(types[r.Kind] || r.Kind)), text(r.Data.Label),
      number(counted && !outgoing(r) ? euros : null, 2), number(counted && outgoing(r) ? euros : null, 2),
      number(counted ? null : euros, 2), text(tr(financialLabel(r.Data.Method) || "")),
      text(label(r.Data.Account)), text(label(r.Data.To)), text(label(r.Data.Wallet)), text(label(r.Data.Bar)),
      text(names.assignments?.[r.ID]?.Name), text(r.Data.Category), text(r.Data.Note), text([...(documents.get(r.ID) || []), ...(r.Own ? [standingIn(r.Own)] : [])].join(", ")),
    ];
  });
  const last = lines.length + 1;
  // Without bookings the total row is row 2, and a sum would refer to itself.
  const total = (j) => {
    let cents = 0;
    for (const line of lines) if (line[j]) cents += Math.round(line[j].v * 100);
    return lines.length
      ? { t: "f", f: "SUM(" + column(j) + "2:" + column(j) + last + ")", v: cents / 100, style: 4 }
      : number(0, 4);
  };
  const table = [headers.map((h) => text(h, 3)), ...lines,
    [null, null, null, text(tr("Total"), 3), total(4), total(5), total(6)]];
  const cell = (c, ref) => {
    if (!c) return "";
    const style = c.style ? ' s="' + c.style + '"' : "";
    if (c.t === "s") return '<c r="' + ref + '"' + style + ' t="inlineStr"><is><t>' + XML(c.v) + "</t></is></c>";
    if (c.t === "f") return '<c r="' + ref + '"' + style + "><f>" + c.f + "</f><v>" + c.v + "</v></c>";
    return '<c r="' + ref + '"' + style + "><v>" + c.v + "</v></c>";
  };
  const widths = [6, 11, 18, 36, 13, 13, 13, 14, 18, 18, 16, 14, 22, 16, 30, 30];
  return '<worksheet xmlns="' + ss + '"><sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
    widths.map((w, j) => '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" customWidth="1"/>').join("") +
    "</cols><sheetData>" +
    table.map((line, i) => '<row r="' + (i + 1) + '">' + line.map((c, j) => cell(c, column(j) + (i + 1))).join("") + "</row>").join("") +
    "</sheetData></worksheet>";
}
const styles =
  '<styleSheet xmlns="' + ss + '"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
// names: definitions are the accounts, wallets and bars whose names replace
// their identifiers; assignments name the event of a cashbook booking.
export function workbook(rows, names = {}) {
  const language = names.language || interfaceLanguage();
  const known = { definitions: new Map([...(names.definitions || []), ...rows]
    .filter((r) => ["account", "wallet", "bar"].includes(r.Kind)).map((r) => [r.ID, r])), assignments: names.assignments,
    numbering: names.numbering };
  const [reviewer, sheetName] = inLanguage(language, () => [reviewerSheet(rows, known), tr("Reviewer view")]);
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="' +
      ct +
      '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    "_rels/.rels":
      '<Relationships xmlns="' +
      rel +
      '"><Relationship Id="book" Type="' +
      doc +
      '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":
      '<workbook xmlns="' +
      ss +
      '" xmlns:r="' +
      doc +
      '"><bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Journal" sheetId="1" r:id="s1"/><sheet name="' +
      XML(sheetName) +
      '" sheetId="2" r:id="s2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="' +
      rel +
      '"><Relationship Id="s1" Type="' +
      doc +
      '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="s2" Type="' +
      doc +
      '/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="st" Type="' +
      doc +
      '/styles" Target="styles.xml"/></Relationships>',
    "xl/styles.xml": styles,
    "xl/worksheets/sheet2.xml": reviewer,
    "xl/worksheets/sheet1.xml":
      '<worksheet xmlns="' +
      ss +
      '"><sheetData>' +
      table(rows)
        .map(
          (r, i) =>
            '<row r="' +
            (i + 1) +
            '">' +
            r
              .map(
                (v, j) =>
                  '<c r="' +
                  String.fromCharCode(65 + j) +
                  (i + 1) +
                  '" ' +
                  (i && j === 0
                    ? 't="d"><v>' + XML(v) + "</v>"
                    : i && j === 3
                      ? 't="n"><v>' + v + "</v>"
                      : 't="inlineStr"><is><t>' + XML(v) + "</t></is>") +
                  "</c>",
              )
              .join("") +
            "</row>",
        )
        .join("") +
      "</sheetData></worksheet>",
  };
  return new Blob(
    [
      zipSync(
        Object.fromEntries(
          Object.entries(files).map(([k, v]) => [k, strToU8(v)]),
        ),
      ),
    ],
    {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  );
}
function csvRows(text) {
  const result = [];
  let row = [],
    v = "",
    quoted = false;
  text = text.replace(/^\ufeff/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        v += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ";" && !quoted) {
      row.push(v);
      v = "";
    } else if (c === "\n" && !quoted) {
      row.push(v.replace(/\r$/, ""));
      result.push(row);
      row = [];
      v = "";
    } else v += c;
  }
  if (quoted) throw Error("Unclosed quotation marks in the CSV file.");
  if (v || row.length) {
    row.push(v.replace(/\r$/, ""));
    result.push(row);
  }
  return result;
}
function xml(file) {
  const text = strFromU8(file);
  if (/<!DOCTYPE|<!ENTITY/i.test(text))
    throw Error("Unsupported XML declaration.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw Error("Invalid XML file.");
  return doc;
}
// Count what fflate will allocate, not only the declared size. Stored entries
// may overlap in the archive, so each must declare its true size, and names
// must be unique.
export function officeFiles(buf) {
  let expanded = 0;
  let count = 0;
  const names = new Set();
  const files = unzipSync(buf, {
    filter(f) {
      const size = Math.max(f.size, f.originalSize);
      const name = f.name.toLowerCase();
      expanded += size;
      if (
        ++count > 2048 ||
        names.has(name) ||
        ![0, 8].includes(f.compression) ||
        (f.compression === 0 && f.size !== f.originalSize) ||
        expanded > 20 << 20 ||
        size > 8 << 20 ||
        /vbaProject|activeX|embeddings|externalLinks|\.\.\//i.test(f.name)
      )
        throw Error("Unsupported Office content or file size.");
      names.add(name);
      return true;
    },
  });
  for (const [n, f] of Object.entries(files))
    if (
      n.endsWith(".rels") &&
      /TargetMode\s*=\s*["']External/i.test(strFromU8(f))
    )
      throw Error("External file relationships are not supported.");
  return files;
}
export async function preview(file, existing) {
  if (file.size > 4 << 20) throw Error("Choose a file of up to 4 MiB for the import preview.");
  const buf = new Uint8Array(await file.arrayBuffer());
  let records;
  if (file.name.toLowerCase().endsWith(".xlsx")) {
    const files = officeFiles(buf),
      sheet = files["xl/worksheets/sheet1.xml"];
    if (!sheet) throw Error("The first worksheet is missing.");
    const strings = files["xl/sharedStrings.xml"]
      ? [...xml(files["xl/sharedStrings.xml"]).querySelectorAll("si")].map(
          (si) => si.textContent,
        )
      : [];
    records = [...xml(sheet).querySelectorAll("sheetData row")].map((row) => {
      const values = [];
      for (const c of row.children) {
        const ref = /^([A-I])[1-9]\d*$/.exec(c.getAttribute("r") || "");
        if (!ref) continue;
        const i = ref[1].charCodeAt(0) - 65;
        values[i] = c.querySelector("f")
          ? "[Review formula]"
          : c.getAttribute("t") === "s"
            ? strings[Number(c.textContent)]
            : c.textContent;
      }
      return values;
    });
  } else {
    records = csvRows(new TextDecoder().decode(buf));
    for (const r of records) {
      if (r[8] === "2") {
        for (let i = 0; i < 8; i++)
          if (r[i]?.startsWith("'") && formulaLike.test(r[i].slice(1))) r[i] = r[i].slice(1);
      }
    }
  }
  if (
    !records.length ||
    ![columns, legacyColumns].some(headers => headers
      .slice(0, 4)
      .every((v, i) => records[0][i] === v || (i === 3 && records[0][i] === (headers === columns ? "Amount_EUR" : "Betrag_EUR"))))
  )
    throw Error("Expected columns: " + columns.slice(0, 4).join(", "));
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", buf)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
  const existingKeys = new Set(existing.map(({ Kind, Data: d }) => JSON.stringify([d.Date, Kind, d.Label, d.Amount])));
  const seen = new Set();
  return records.slice(1).map((r, i) => {
    let Amount = null;
    try {
      Amount =
        ["Amount_EUR", "Betrag_EUR"].includes(records[0][3])
          ? cents(r[3])
          : /^\d{1,12}$/.test(r[3])
            ? Number(r[3])
            : null;
    } catch {
      // Keep invalid amounts null for the import review.
    }
    const sig = JSON.stringify([r[0], r[1], r[2], Amount]);
    const dup = seen.has(sig) || existingKeys.has(sig);
    const day = new Date(r[0] + "T00:00:00Z");
    const validDay = /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === r[0];
    seen.add(sig);
    return {
      source: hash,
      row: i + 2,
      label: r[2],
      date: r[0],
      kind: r[1],
      amount: Amount,
      status:
        Amount == null || !Object.hasOwn(types, r[1]) || !validDay
          ? "Needs review"
          : dup
            ? "Possible duplicate"
            : "Ready for review",
    };
  });
}
async function fileDigest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}
// Windows keeps these names for devices, with or without an extension.
const deviceName = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(?:\.|$)/i;
// A file name that unpacks as one plain file on every system.
export function plainName(name, fallback) {
  const clean = Array.from(String(name || "").normalize("NFC"), (c) => (c < " " || c === "\u007f" ? "_" : c))
    .join("").replace(/[<>:"/\\|?*]+/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");
  const [, stem = clean, ext = ""] = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(clean) || [];
  return notDevice((stem.slice(0, 100) || fallback) + ext);
}
const notDevice = (name) => (deviceName.test(name) ? "_" + name : name);
// The cash audit on record, and how many bookings differ from the books its auditors saw.
const recordedAudit = ({ Day, Until, Auditors, Result, Note, Bookings, Compared, Asked, Settled, Fingerprint, Changes }) => ({
  day: Day, booksUntil: Until, auditors: Auditors, result: Result, note: Note, bookings: Bookings, compared: Compared,
  queries: Asked, queriesSettled: Settled, fingerprint: Fingerprint, changedSince: Changes?.length || 0,
});
// The files of the bookings, each with the number of its booking in the
// reviewer's sheet. sheets: the substitute receipts, as PDF, by booking.
async function bookingFiles(rows, numbers, sheets = new Map()) {
  const files = {}, names = [], taken = new Set(), identities = new Set();
  const add = async (id, number, own, bytes) => {
    const name = (number ? number + "_" : "") + own, dot = name.lastIndexOf(".");
    let path = "dateien/" + name;
    for (let i = 2; taken.has(path.toLowerCase()); i++) path = "dateien/" + name.slice(0, dot) + "-" + i + name.slice(dot);
    taken.add(path.toLowerCase());
    files[path] = bytes;
    names.push({ id, path, sha256: await fileDigest(bytes) });
  };
  for (const r of rows) {
    const d = r.Data;
    if (sheets.has(r.ID)) await add(r.ID, numbers.get(r.ID), "Eigenbeleg.pdf", new Uint8Array(await sheets.get(r.ID).arrayBuffer()));
    for (const [k, ext] of [["PDF", "pdf"], ["DOCX", "docx"], ["File", "bin"]]) {
      if (!d[k]) continue;
      if (identities.has(r.ID + "\u0000" + k)) throw Error("Duplicate document identity in the evidence export.");
      identities.add(r.ID + "\u0000" + k);
      // A supporting document keeps its name, but its extension follows the
      // detected type, as when it is downloaded alone, so a chosen name
      // cannot pick another program to open it.
      await add(r.ID, numbers.get(r.ID) || numbers.get(d.Reference), k === "File"
        ? notDevice(evidenceName(plainName(d.Filename || d.Label, r.Kind), evidenceMime(d[k])))
        : plainName((d.Number ? "Original-" + d.Number : d.Label) + "." + ext, r.Kind), Uint8Array.from(atob(d[k]), (c) => c.charCodeAt(0)));
    }
  }
  return { files, names };
}
// The files of a workspace's review package, each by its path: the bookings, the reports, the receipts and, for
// programs, what there is with its checksums.
export async function evidenceFiles(s, rows, reports = {}, scope = {}) {
  const files = {
    "Kassenbuch.csv": new Uint8Array(await readableJournal(rows, scope.numbering || rows).arrayBuffer()),
    "Journal.xlsx": new Uint8Array(await workbook(rows, { definitions: scope.names, assignments: s.event?.General ? s.assignments : undefined, numbering: scope.numbering }).arrayBuffer()),
    // Unchanged, so the journal can be imported again.
    "technisch/Journal.csv": new Uint8Array(await csv(rows).arrayBuffer()),
  };
  const numbered = journalNumbers(rows, scope.numbering), width = String(numbered.at(-1)?.number ?? 0).length;
  const numbers = new Map(numbered.map(({ row, number }) => [row.ID, String(number).padStart(width, "0")]));
  const audit = s.cashAudits?.[0];
  for (const [name, blob] of Object.entries(reports))
    files[packagedName(name)] = new Uint8Array(await blob.arrayBuffer());
  const booked = await bookingFiles(rows, numbers, scope.sheets);
  Object.assign(files, booked.files);
  const requiredReports = [
    "Review-report.pdf",
    "Review-report.docx",
    "Document-register.pdf",
    "Document-register.docx",
  ].map(packagedName);
  const missingReports = requiredReports.filter((name) => !files[name]?.length);
  const missingFiles = rows.flatMap((r) => {
    if (r.Kind === "attachment" && (!r.Data.File || r.Data.uploadPending))
      return [{ id: r.ID, format: "Supporting document" }];
    if (r.Kind === "original")
      return ["PDF", "DOCX"]
        .filter((k) => !r.Data[k])
        .map((format) => ({ id: r.ID, format }));
    return [];
  });
  const closing = closure(rows, !!s.event?.Accounts, s.closed, scope.accountDefinitions, scope.period ? scope.ends : undefined, !!s.event && zeroStart(s.event.General, scope.numbering || rows, scope.period ? scope.starts : undefined, !!s.event.Accounts));
  const technicallyComplete =
    closing["report.export_set"].completeness_status === "complete" &&
    s.closed === true &&
    !scope.period &&
    s.pending === 0 &&
    !s.ops.length &&
    !s.conflicts.length &&
    !missingFiles.length &&
    !missingReports.length;
  const outputs = await Promise.all(
    Object.keys(files)
      .filter((path) => !path.startsWith("dateien/"))
      .map(async (path) => ({ path, sha256: await fileDigest(files[path]) })),
  );
  files["manifest.json"] = strToU8(
    JSON.stringify(
      {
        stand: s.synced || null,
        geraet: s.device,
        // The installation's organization profile the reports name as sender.
        organisationsprofil: s.organizationVersion || null,
        vorgaenge: rows.map((r) => ({
          id: r.ID,
          revision: r.Revision,
          art: r.Kind,
        })),
        belegdateienAusstaendig: rows
          .filter(
            (r) =>
              r.Kind === "attachment" && (!r.Data.File || r.Data.uploadPending),
          )
          .map((r) => r.ID),
        geraeteOhneEnde: s.pending ?? null,
        geraetevorfaelle: (s.devices || [])
          .filter((d) => d.IncidentState)
          .map((d) => ({
            geraet: d.ID,
            status: d.IncidentState,
            letzteFolge: d.Last,
          })),
        ausstehend: s.ops.length,
        konflikte: s.conflicts.length,
        manifestVersion: 3,
        walletReceiptAllocations: scope.allocations || [],
        workspace: { id: s.event?.ID, name: s.event?.Name, fiscalYear: s.event?.Year,
          starts: scope.starts || s.event?.Starts, ends: scope.ends || s.event?.Ends },
        reconciliation: closing["report.closing"],
        independentReview: audit ? recordedAudit(audit) : "not_recorded",
        sourceQuestions: rows.filter(r => r.Kind === "source-question").map(r => ({
          id: r.ID, revision: r.Revision, question: r.Data.Label, source: r.Data.Reference,
          status: r.Data.Status, note: r.Data.Note || "",
        })),
        registeredFilesComplete: !missingFiles.length,
        technicallyComplete,
        veranstaltung: s.event?.ID || null,
        periode: scope.period || null,
        veranstaltungAbgeschlossen: s.closed === true,
        freigegeben: false,
        paketstatus: technicallyComplete
          ? "Technisch vollständig · " + (audit ? "Kassenprüfung vom " + documentDate(audit.Day, "de") + " erfasst" : "unabhängige Prüfung nicht erfasst")
          : "In Vorbereitung / unvollständig",
        fehlendeDateien: missingFiles,
        fehlendeBerichte: missingReports,
        offeneGeraete: (s.devices || [])
          .filter((d) => !d.Sealed)
          .map((d) => ({ id: d.ID, name: d.Name })),
        vorlagenstaende: scope.templates || {},
        exportdateien: outputs,
        dateien: booked.names,
        ohneOriginalbeleg: rows.filter((r) => r.Own).map(({ ID, Own }) => ({
          id: ID, art: Own.Proof === "own" ? "Eigenbeleg" : "kein Beleg nötig", grund: Own.Reason, vermerktVon: Own.By, vermerktAm: Own.At,
        })),
      },
      null,
      2,
    ),
  );
  return files;
}
// What is compressed already is only put in: trying again takes long with many receipts, and saves nothing.
const compressed = /\.(pdf|jpe?g|png|docx|xlsx)$/i;
export const packed = (files) => new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, compressed.test(path) ? [bytes, { level: 0 }] : bytes])))], { type: "application/zip" });
export const evidence = async (...given) => packed(await evidenceFiles(...given));
