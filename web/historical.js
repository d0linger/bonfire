import { officeFiles } from "./exchange.js";
import { cents } from "./domain.js";
const parse = (bytes) => {
  const source = new TextDecoder().decode(bytes);
  if (/<!ENTITY|<!DOCTYPE/i.test(source))
    throw Error("Invalid XML declaration.");
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.querySelector("parsererror")) throw Error("Invalid XML.");
  return doc;
};
const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
const excluded = (text) => /gemeinde|globalbudget/i.test(text);
const money = /betrag|einnahme|ausgabe|soll|haben|eingang|ausgang/i;
// Totals, carry-forwards and balances summarise other rows; they are no booking.
// A balance is named as a caption, such as "Endbestand" or a cell starting with
// "Bestand", not in a description such as a sale "aus Bestand".
const summarising = /summe|ergebnis|\u00fcbertrag|gesamt|saldo|\b(?:kassen|kassa|anfangs|end|schluss|bar|bank|konto|buch|ist|soll)[\s-]?bestand\b|(?:^|\u00b7)\s*bestand\b|kassastand|kontostand|\bstand (?:per|am|zum)\b/i;
// A count of notes and coins lists denominations, such as "50 €" or "0,20",
// under a caption such as "Scheine"; a booking that mentions coins is no count.
const denomination = /^\s*(?:\u20ac\s*)?(?:500|200|100|50|20|10|5|2|1|0[.,](?:50|20|10|05|02|01))(?:[.,]00)?\s*(?:\u20ac|eur|euro|cent|ct)?\s*$/i;
const counting = /st\u00fcckelung|\bscheine?\b|\bm\u00fcnzen?\b|nominale/i;
const countCaption = /^\s*(?:st\u00fcckelung|scheine?|m\u00fcnzen?|nominale)\s*:?\s*$/i;
// A sum over other rows, whole columns or rows, or another sheet totals them;
// a sum within its own row is a calculation. Conditional and product sums,
// database sums and aggregates are sums too.
const sumFunction =
  /\b(?:SUM|SUMME|SUMIFS?|SUMMEWENNS?|SUMPRODUCT|SUMMENPRODUKT|DSUM|DBSUMME|AGGREGATE|AGGREGAT|TEILERGEBNIS|SUBTOTAL)\s*\(/i;
const wholeRange = /!|(?<![A-Z0-9_$])\$?[A-Z]{1,3}\s*:\s*\$?[A-Z]{1,3}(?![A-Z0-9_(])|(?<![A-Z0-9_$])\$?\d+\s*:\s*\$?\d+(?![\d(])/i;
const referencedRows = (formula) =>
  [...formula.matchAll(/(?<![A-Z0-9_.])\$?[A-Z]{1,3}\$?(\d+)(?![\d(A-Z_])/gi)].map((m) => Number(m[1]));
// A reference built from text could name any rows, so its sum counts as a total.
const builtReference = /\b(?:INDIRECT|INDIREKT|OFFSET|BEREICH\.VERSCHIEBEN)\s*\(/i;
// Other quoted text is no reference, and a reference naming its own sheet
// alone stays on it; one spanning sheets or naming another workbook does not.
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A table's column, such as Tabelle1[Betrag], sums the table's rows; items of
// the current row, [@Betrag], [@[Netto]:[Steuer]] or [[#This Row],[Betrag]],
// stay in it. A table's name is read from its first character only, so a long
// name is not scanned again from each of its characters.
const currentRowItem = /(?:(?<![\w.\\])[A-Z_\\][\w.]*)?(?:\[@\[[^\]]*\](?::\[[^\]]*\])?\]|\[@[^\]]*\]|\[\[#(?:This Row|Diese Zeile)\](?:,\[[^\]]*\](?::\[[^\]]*\])?)*\])/gi;
// The text within the parentheses of the formula's sums. A factor outside
// them, such as $J$1 in SUM(C8:E8)*$J$1, does not make a sum reach other rows.
// The formula is read once, so nested or unclosed sums cost no second pass.
// A quoted sheet name, such as 'FY)2026', and a table reference, such as
// Tab[Betrag (netto)], may hold parentheses: they are taken as they stand and
// open or close nothing. Within a table reference an apostrophe escapes the
// next character, as in DeptSales['#OfItems], and starts no sheet name.
const sumCall = new RegExp(sumFunction.source, "gi");
const sumArguments = (formula) => {
  const opens = new Set(Array.from(formula.matchAll(sumCall), (m) => m.index + m[0].length - 1));
  const frames = [];
  let depth = 0;
  let brackets = 0;
  let text = "";
  for (let i = 0; i < formula.length; i++) {
    const c = formula[i];
    if (brackets || c === "[") {
      const piece = c === "'" ? formula.slice(i, i + 2) : c;
      if (c === "'") i++;
      else if (c === "[") brackets++;
      else if (c === "]") brackets--;
      if (depth) text += piece;
      continue;
    }
    if (c === "'") {
      let end = i + 1;
      while (end < formula.length && !(formula[end] === "'" && formula[end + 1] !== "'")) end += formula[end] === "'" ? 2 : 1;
      if (depth) text += formula.slice(i, end + 1);
      i = end;
      continue;
    }
    if (c === "(") {
      frames.push(opens.has(i));
      if (opens.has(i)) depth++;
    } else if (c === ")" && frames.pop()) {
      depth--;
      text += ",";
      continue;
    }
    if (depth) text += c;
  }
  return text;
};
export const sumsOtherRows = (formula, own, sheet) => {
  const unquoted = formula.replace(/"(?:[^"]|"")*"/g, '""');
  if (!sumFunction.test(unquoted)) return false;
  if (builtReference.test(unquoted)) return true;
  const ownSheet = new RegExp("(?<![\\w.':\\]])(?:'" + literal(sheet.replaceAll("'", "''")) + "'|" + literal(sheet) + ")!", "gi");
  const summed = sumArguments(unquoted.replace(ownSheet, "").replace(currentRowItem, "0"));
  if (summed.includes("[")) return true;
  return wholeRange.test(summed) || referencedRows(summed).some((n) => n !== own);
};
// Settlement and count sheets record how cash was counted, not bookings,
// unless the sheet is named as the cashbook.
const cashbookSheet = (name) => /journal|kassabuch|kassenbuch|buchungen/i.test(name);
const settlementSheet = (name) =>
  /abrechnung|z\u00e4hlung|zaehlung|kassasturz|st\u00fcckelung/i.test(name) && !cashbookSheet(name);
const localDate = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/;
function sourceCents(value) {
  if (!/^-?\d+(?:[.,]\d{1,2})?$/.test(value)) return null;
  try {
    return (value.startsWith("-") ? -1 : 1) * cents(value.replace(/^-/, ""));
  } catch {
    return null;
  }
}
function simpleSum(formula, cells) {
  const m = /^(?:SUM|SUMME)\(\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)\)$/i.exec(
    formula.trim(),
  );
  if (!m || m[1] !== m[3]) return null;
  const start = Number(m[2]), end = Number(m[4]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 1 || end > 1048576 || start > end || end - start > 10000) return null;
  let total = 0n;
  for (let i = start; i <= end; i++) {
    const cell = cells.get(m[1].toUpperCase() + i);
    if (!cell || (cell.value === "" && cell.formula === null)) continue;
    if (cell.formula !== null || cell.type !== "n") return null;
    const n = sourceCents(cell.value);
    if (n === null) return null;
    total += BigInt(n);
  }
  return Number.isSafeInteger(Number(total)) ? Number(total) : null;
}
export async function historyPreview(file, role, year) {
  if (file.size > 4 << 20) throw Error("The file exceeds 4 MiB.");
  if (!/^\d{4}$/.test(year))
    throw Error("Enter the year of the historical records.");
  const bytes = new Uint8Array(await file.arrayBuffer()),
    files = officeFiles(bytes);
  const book = parse(files["xl/workbook.xml"]),
    rels = parse(files["xl/_rels/workbook.xml.rels"]);
  if (!["D1", "D8"].includes(role)) throw Error("Unknown source role.");
  const date1904 = ["1", "true"].includes(
    all(book, "workbookPr")[0]?.getAttribute("date1904"),
  );
  const dateStyle = new Set();
  if (files["xl/styles.xml"]) {
    const styles = parse(files["xl/styles.xml"]);
    const custom = new Map(
      all(styles, "numFmt").map((f) => [
        Number(f.getAttribute("numFmtId")),
        f.getAttribute("formatCode") || "",
      ]),
    );
    const xfs = all(styles, "cellXfs")[0];
    if (xfs)
      all(xfs, "xf").forEach((xf, i) => {
        const n = Number(xf.getAttribute("numFmtId"));
        const pattern = (custom.get(n) || "").replace(
          /"[^"]*"|\[[^\]]*\]|\\./g,
          "",
        );
        if ((n >= 14 && n <= 17) || n === 22 || /[yd]/i.test(pattern))
          dateStyle.add(i);
      });
  }
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const strings = files["xl/sharedStrings.xml"]
    ? all(parse(files["xl/sharedStrings.xml"]), "si").map((n) => n.textContent)
    : [];
  const sha = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
  const result = [];
  for (const [ix, sheet] of all(book, "sheet").entries()) {
    const name = sheet.getAttribute("name");
    if (/gemeinde|globalbudget/i.test(name)) continue;
    const id = sheet.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "id",
    );
    const target = all(rels, "Relationship")
      .find((r) => r.getAttribute("Id") === id)
      ?.getAttribute("Target");
    if (!target) continue;
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target;
    if (!files[path]) throw Error("The worksheet is missing.");
    const sheetRows = all(parse(files[path]), "row").map((row) => ({
      number: Number(row.getAttribute("r")),
      cells: all(row, "c").map((c) => {
        const type = c.getAttribute("t") || "n",
          ref = c.getAttribute("r") || "";
        const raw = all(c, "v")[0]?.textContent ?? "";
        const value =
          type === "s" && raw !== ""
            ? (strings[Number(raw)] ?? "")
            : type === "inlineStr"
              ? all(c, "t")
                  .map((n) => n.textContent)
                  .join("")
              : raw;
        return {
          ref,
          col: ref.replace(/\d+$/, ""),
          type,
          value,
          formula: all(c, "f")[0]?.textContent ?? null,
          style: Number(c.getAttribute("s") || 0),
        };
      }),
    }));
    const byRef = new Map(
      sheetRows.flatMap((r) => r.cells.map((c) => [c.ref, c])),
    );
    let headings = new Map();
    const sheetResult = [];
    let countRows = 0;
    for (const row of sheetRows) {
      const texts = row.cells.filter(
        (c) => ["s", "inlineStr", "str"].includes(c.type) && c.value.trim(),
      );
      const matchesPriorHeader = texts.some((c) =>
        headings.get(c.col)?.toLowerCase() === c.value.trim().toLowerCase() &&
        /^(datum|buchungsdatum|bezeichnung|beschreibung|buchungstext)$/i.test(c.value.trim()));
      const hasBookingValue = row.cells.some((c) => {
        if (c.formula !== null || c.type === "d" || localDate.test(c.value) ||
            /^\d{4}-\d{2}-\d{2}$/.test(c.value)) return true;
        if (c.type !== "n" || c.value === "") return false;
        const yearAnnotation = /^\d{4}$/.test(c.value) && !dateStyle.has(c.style) &&
          !headings.has(c.col) && (!headings.size || matchesPriorHeader);
        return !yearAnnotation;
      });
      const header = !hasBookingValue &&
        texts.some((c) =>
          /^(datum|buchungsdatum|bezeichnung|beschreibung|buchungstext)$/i.test(
            c.value.trim(),
          ),
        ) &&
        texts.some((c) =>
          /^(einnahmen?|ausgaben?|betrag|soll|haben|eingang|ausgang)$/i.test(
            c.value.trim(),
          ) || /^(?:gemeinde(?:\s+\d{4})?$|globalbudget\b)/i.test(c.value.trim()),
        );
      if (header) {
        headings = new Map(texts.map((c) => [c.col, c.value.trim()]));
        continue;
      }
      const cells = row.cells.filter(
        (c) => !excluded(headings.get(c.col) || ""),
      );
      const label = cells
        .filter((c) => texts.includes(c))
        .map((c) => c.value)
        .join(" · ")
        .slice(0, 195);
      if (!label && !headings.size) continue;
      const counted = denomination.test(label) ||
        cells.some((c) => (texts.includes(c) && countCaption.test(c.value)) || counting.test(headings.get(c.col) || ""));
      if (counted) countRows++;
      // A row with an amount in one money column leaves the other one empty.
      const filled = cells.some((c) => money.test(headings.get(c.col) || "") && (c.value !== "" || c.formula !== null));
      let date = "",
        origin = "Check the date";
      const dates = new Set();
      for (const c of cells) {
        const isDate =
          /datum/i.test(headings.get(c.col) || "") ||
          dateStyle.has(c.style) ||
          c.type === "d";
        const match = localDate.exec(c.value);
        let day = "",
          source = "";
        if (match) {
          day =
            (match[3] || year) +
            "-" +
            match[2].padStart(2, "0") +
            "-" +
            match[1].padStart(2, "0");
          source = match[3] ? "Cell date" : "Manually selected source year";
        } else if (c.type === "d") {
          day = c.value.slice(0, 10);
          source = "ISO cell date";
        } else if (
          isDate &&
          c.type === "n" &&
          /^\d+(\.\d+)?$/.test(c.value) &&
          Number(c.value) < 2958466
        ) {
          const serial = Math.floor(Number(c.value));
          if (serial === 60 && !date1904) {
            dates.add(c.ref);
            continue;
          }
          day = new Date(
            epoch + (serial + (!date1904 && serial < 60 ? 1 : 0)) * 86400000,
          )
            .toISOString()
            .slice(0, 10);
          source = "Excel date";
        }
        if (isDate || match) dates.add(c.ref);
        if (
          !date &&
          day &&
          /^\d{4}-\d{2}-\d{2}$/.test(day) &&
          !isNaN(Date.parse(day)) &&
          new Date(day).toISOString().slice(0, 10) === day
        ) {
          date = day;
          origin = source;
        }
      }
      for (const c of cells) {
        if (dates.has(c.ref) || (c.type !== "n" && c.formula === null))
          continue;
        const heading = headings.get(c.col) || "";
        if (
          /^(lfd\.?\s*nr\.?|nummer|anzahl|menge|jahr|belegnummer)$/i.test(
            heading,
          )
        )
          continue;
        if (c.value === "" && c.formula === null && (!money.test(heading) || filled))
          continue;
        const signed = sourceCents(c.value),
          amount = signed === null ? null : Math.abs(signed);
        const check = c.formula !== null ? simpleSum(c.formula, byRef) : null;
        const total = c.formula !== null && (check !== null || sumsOtherRows(c.formula, row.number, name));
        const aggregate = total || summarising.test(label) || summarising.test(heading);
        const noBooking = aggregate || counted;
        const mismatch = check !== null && signed !== null && check !== signed;
        // Another formula's stored value is imported once a person has checked it.
        // A shared formula stored without its text cannot be checked.
        const unreadable = c.formula !== null && c.formula.trim() === "";
        const blocked =
          role === "D8" || mismatch || noBooking || signed === null || signed < 0 || unreadable ||
          (c.formula !== null && c.value === "");
        const kind = noBooking
          ? ""
          : /einnahm|eingang/i.test(heading)
            ? "income"
            : /ausgab|ausgang/i.test(heading)
              ? "expense"
              : "";
        sheetResult.push({
          source: sha,
          sheet: name,
          cell: c.ref,
          row: row.number,
          key: ix + "-" + c.ref,
          label: label || heading,
          raw: c.formula === null ? c.value : "=" + c.formula,
          cached: c.formula === null ? null : c.value,
          calculatedCent: check,
          differenceCent:
            check === null || signed === null ? null : signed - check,
          column: heading,
          yearOrigin: origin,
          date,
          amount,
          kind,
          status:
            role === "D8"
              ? "Subsequent template · comparison only"
              : mismatch
                ? "The formula and cached result differ"
                : aggregate
                  ? "No booking · total, carry-forward or balance"
                  : counted
                    ? "No booking · count of notes and coins"
                    : amount === null
                      ? "Missing or unreadable amount"
                      : signed < 0
                        ? "Negative source amount requires manual reconciliation"
                        : unreadable
                          ? "Formula text unavailable · record the booking by hand"
                          : c.formula !== null
                          ? "Formula · import the stored value after checking it"
                          : "Review individual booking",
          blocked,
          noBooking,
          formula: c.formula !== null,
        });
      }
    }
    // A count or settlement sheet holds no bookings at all; a few counted notes
    // on a sheet named as the cashbook leave its bookings to review.
    if (settlementSheet(name) || (countRows >= 3 && !cashbookSheet(name)))
      for (const r of sheetResult)
        if (!r.noBooking && role !== "D8")
          Object.assign(r, { kind: "", blocked: true, noBooking: true, status: "No booking · count or settlement sheet" });
    result.push(...sheetResult);
  }
  return result;
}
