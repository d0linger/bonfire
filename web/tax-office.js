// Donation data for the tax office, built from an approved review run.
//
// Path A: the fire brigade federation's Excel sheet, one line per donor with
// the yearly total, which the federation's portal takes and transmits.
// Path B: BONFIRE's own file for FinanzOnline (built by the server), which
// names each donor by the identifier the central register returns. The
// register lookup is a CSV file the brigade uploads to the register; its
// result file is read back here.
import { strToU8, unzipSync, strFromU8, zipSync } from "fflate";

/** @typedef {{ Vorname: string, Nachname: string, Geburtsdatum: string, PLZ?: string, Ort?: string, VBPK?: string }} Person */
/** @typedef {{ Vorgang: string, Kontakt?: string, BetragCent: number, Person: Person }} Line */

// One donor per identifier, or per contact without one, with the yearly
// total, in the order of the names. A merged duplicate keeps its bookings
// and shares the identifier of the contact kept, as the FinanzOnline file does.
/** @param {Line[]} lines */
export function donorTotals(lines) {
  const donors = new Map();
  for (const line of lines) {
    const key = line.Person.VBPK ? "vbpk:" + line.Person.VBPK : line.Kontakt || line.Vorgang;
    const donor = donors.get(key) || { contact: key, person: line.Person, cents: 0 };
    donor.cents += line.BetragCent;
    donors.set(key, donor);
  }
  const collator = new Intl.Collator("de", { sensitivity: "base" });
  return [...donors.values()].sort(
    (a, b) => collator.compare(a.person.Nachname, b.person.Nachname) || collator.compare(a.person.Vorname, b.person.Vorname),
  );
}

// Excel's day number of a date: days since 30 December 1899, one fewer
// before March 1900, where Excel counts a 29 February 1900.
/** @param {string} day */
export const excelDay = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  // Excel counts from 1900; Date.UTC would read a two-digit year as 19xx.
  if (y < 1900) throw Error("A donor's date of birth lies before 1900. Correct it before building the sheet.");
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
  return day < "1900-03-01" ? days - 1 : days;
};
// Characters XML 1.0 does not allow are left out, so the sheet stays readable.
// eslint-disable-next-line no-control-regex
const forbidden = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const XML = (v) => String(v).replace(forbidden, "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
const ss = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/package/2006/relationships";
const doc = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
// The federation's template: sheet "Tabelle1" with these headers, the date of
// birth as a date and the yearly total as a number in euros.
const federationHeaders = ["Spender Vorname", "Spender Nachname", "Spender Geb.Datum", "PLZ (optional!)", "Ort  (optional!)", "Jahresbetrag"];

/** @param {Line[]} lines @returns {Uint8Array} */
export function federationSheet(lines) {
  const text = (ref, v) => (v ? '<c r="' + ref + '" t="inlineStr"><is><t>' + XML(v) + "</t></is></c>" : "");
  const rows = donorTotals(lines).map(({ person, cents }, i) => {
    const r = i + 2;
    return '<row r="' + r + '">' + text("A" + r, person.Vorname) + text("B" + r, person.Nachname) +
      '<c r="C' + r + '" s="1"><v>' + excelDay(person.Geburtsdatum) + "</v></c>" + text("D" + r, person.PLZ) + text("E" + r, person.Ort) +
      '<c r="F' + r + '" s="2"><v>' + (cents / 100).toFixed(2) + "</v></c></row>";
  });
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="' + rel + '"><Relationship Id="book" Type="' + doc + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": '<workbook xmlns="' + ss + '" xmlns:r="' + doc + '"><sheets><sheet name="Tabelle1" sheetId="1" r:id="s1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="' + rel + '"><Relationship Id="s1" Type="' + doc + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="st" Type="' + doc + '/styles" Target="styles.xml"/></Relationships>',
    "xl/styles.xml":
      '<styleSheet xmlns="' + ss + '"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml":
      '<worksheet xmlns="' + ss + '"><cols><col min="1" max="2" width="20" customWidth="1"/><col min="3" max="3" width="18" customWidth="1"/><col min="4" max="5" width="22" customWidth="1"/><col min="6" max="6" width="15" customWidth="1"/></cols><sheetData>' +
      '<row r="1">' + federationHeaders.map((h, j) => text(String.fromCharCode(65 + j) + "1", h)).join("") + "</row>" + rows.join("") +
      "</sheetData></worksheet>",
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
}

// A value of the lookup file: no separator and no line break inside.
const cell = (v) => String(v || "").replace(/[;\s]+/g, " ").trim();
const germanDay = (day) => day.split("-").reverse().join(".");

// The register lookup for the donors without an identifier. LAUFNR is the
// contact, so that the result is read back onto it. The header names who to
// contact about the file, the brigade's administrative code (VKZ) and the
// encrypted identifier for tax that is asked for.
/** @param {Line[]} lines @param {{ contact: string, email: string, vkz: string, period: string }} sender */
export function registerLookup(lines, sender) {
  const vkz = cell(sender.vkz);
  if (!/^[A-Za-z0-9-]{1,30}$/.test(vkz)) throw Error("Enter the brigade's administrative code (VKZ) as the register assigned it.");
  const wanted = donorTotals(lines.filter((line) => !line.Person.VBPK && line.Kontakt));
  if (!wanted.length) throw Error("Every donor of this review already has an identifier.");
  const text = [
    "KONTAKT=" + cell(sender.contact),
    "EMAIL=" + cell(sender.email),
    "REFERENZ=" + cell("Spendenmeldung " + sender.period + " nach § 18 EStG"),
    "VKZ=" + vkz,
    "VERSCHLÜSSELTEBPK=BMF+SA",
    "TRENNZEICHEN=;",
    "DATUMSFORMAT=TT.MM.JJJJ",
    "MEHRFACHTREFFER=FALSE",
    // Exactly one empty line ends the header.
    "",
    "LAUFNR;NACHNAME;VORNAME;GEBDATUM;PLZ",
    ...wanted.map(({ contact, person }) =>
      [contact, person.Nachname, person.Vorname, germanDay(person.Geburtsdatum), person.PLZ].map(cell).join(";")),
  ].join("\r\n") + "\r\n";
  return { name: "BPK_" + vkz + "_" + sender.period.replace(/[^0-9A-Za-z]/g, "") + ".csv", text, count: wanted.length };
}

// The identifiers of a register lookup's result: its file of encrypted
// identifiers, or the result ZIP that holds it, each with the date of birth it
// was looked up for, and the name, which the server compares with the contact's.
/** @param {Uint8Array} bytes @returns {{ Kontakt: string, VBPK: string, Geburtsdatum: string, Vorname: string, Nachname: string }[]} */
export function readRegisterResult(bytes) {
  let text;
  // A result for 10,000 donors is a few MB; far larger files are not one.
  if (bytes.length > 64 << 20) throw Error("This is not a result file of the register lookup.");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // Every matching file is counted, but only the first is unpacked: a ZIP
    // with two results is refused, so none is read for the wrong lookup.
    let found = 0;
    const files = unzipSync(bytes, {
      filter: (file) => /_VERSCHL_BPK\.csv$/i.test(file.name) && ++found === 1 && file.originalSize <= 64 << 20,
    });
    if (found > 1) throw Error("The ZIP file holds several files of encrypted identifiers. Read in each result file on its own.");
    const [name] = Object.keys(files);
    if (!name) throw Error("The ZIP file holds no file of encrypted identifiers.");
    text = strFromU8(files[name]);
  } else text = new TextDecoder().decode(bytes);
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/);
  const start = lines.findIndex((line) => /^"?LAUFNR"?;/.test(line));
  if (start < 0) throw Error("This is not a result file of the register lookup.");
  const unquote = (v) => v.replace(/^"(.*)"$/, "$1").trim();
  const header = lines[start].split(";").map(unquote);
  const column = header.findIndex((name) => name.includes("BMF+SA")), born = header.indexOf("GEBDATUM");
  const given = header.indexOf("VORNAME"), family = header.indexOf("NACHNAME");
  if (column < 0 || born < 0 || given < 0 || family < 0) throw Error("The result holds no encrypted identifier for tax (BMF+SA).");
  // A calendar day only: the server refuses 31.02., and a batch after the
  // first would fail when the earlier ones are stored already.
  const isoDay = (v) => {
    const iso = (/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(v || "") || []).slice(1).reverse().join("-");
    const day = new Date(iso + "T00:00:00Z");
    return iso >= "0001-01-01" && !isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : "";
  };
  const keys = lines.slice(start + 1).filter((line) => line.trim()).map((line) => {
    const values = line.split(";").map(unquote);
    return { Kontakt: values[0], VBPK: values[column] || "", Geburtsdatum: isoDay(values[born]), Vorname: values[given] || "", Nachname: values[family] || "" };
  }).filter((key) => key.VBPK);
  // As the server takes them: a contact, a date of birth and 128 bytes in
  // canonical base64. One bad line would refuse its whole batch, so the file
  // is refused here, before any. Lines the register did not answer are left out.
  if (keys.some((key) => !/^[a-zA-Z0-9_.:-]{1,160}$/.test(key.Kontakt) || !key.Geburtsdatum || !validIdentifier(key.VBPK))) throw Error("The file holds an invalid line. Read the result file of the register lookup as it was returned.");
  return keys;
}
function validIdentifier(v) {
  if (!/^[0-9A-Za-z+/]{168}[0-9A-Za-z+/=]{4}$/.test(v)) return false;
  try {
    const raw = atob(v);
    return raw.length === 128 && btoa(raw) === v;
  } catch {
    return false;
  }
}
