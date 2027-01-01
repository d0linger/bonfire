// @ts-check
// Reads a bank statement into lines.
//   - CAMT.053 (ISO 20022) comes as an XML document from the browser's own
//     parser, which resolves no external entities; any version of the schema
//     reads, as elements are found by their local names.
//   - A CSV export reads with the columns their names tell. Without names, as
//     from ELBA and easybank, or with others than are known here, what stands
//     in them tells. Where that does not either, the person names them.
// A line's amount is in cents, positive for money received and negative for
// money paid; its date is the booking date as YYYY-MM-DD.
import { today } from "./shared.js";
import { plainIBAN, possibleIBAN } from "./iban.js";

/**
 * A statement's XML document, parsed by the browser without a document type
 * or entities, which no bank export needs.
 * @param {string} text @returns {Document}
 */
export function camtDocument(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("Unsupported XML declaration.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw Error("Invalid XML file.");
  return doc;
}

/**
 * said: what the columns of the file say, where a text was taken apart. written: the day as the bank wrote it, where it counts on another one.
 * @typedef {{ text: string, party: string, iban: string, reference: string }} Said
 * @typedef {Said & { n: number, date: string, cents: number, bankRef: string, written?: string, said?: Said }} StatementLine
 * sender: who paid, where the file names payer and payee in two columns. more: further columns with words.
 * @typedef {{ date: number, amount: number, text?: number, reference?: number, party?: number, sender?: number, iban?: number, credit?: number, debit?: number, currency?: number, more?: number[] }} Mapping
 */

/** The most lines one statement may bring. */
export const statementLimit = 2000;
const tooLong = () => Error("The statement has more than " + statementLimit + " lines.");
// The largest amount the cashbook takes.
const maximumCents = 999999999999;

/**
 * An amount as banks write it: "1.234,56", "-1234.56", "1 234,56 €", "(12,00)".
 * A separator followed by three digits groups thousands; by one or two, it
 * marks the cents.
 * @param {string} raw @returns {number} cents, signed
 */
export function statementCents(raw) {
  // An empty cell says so in a message of its own, which reads in German too.
  if (!String(raw).trim()) throw Error("Missing amount");
  let text = String(raw).replace(/[\s\u00a0'€]|EUR/g, "").replace(/[−–]/g, "-");
  let sign = 1;
  // One sign, before or after the number, or brackets: "(-5)" or "-5-" could
  // mean either direction.
  if (/^\(.*\)$/.test(text)) [text, sign] = [text.slice(1, -1), -1];
  else if (/^[+-]/.test(text)) [text, sign] = [text.slice(1), text[0] === "-" ? -1 : 1];
  else if (/-$/.test(text)) [text, sign] = [text.slice(0, -1), -1];
  const m = /^(\d{1,3}(?:([.,])\d{3})*|\d+)(?:([.,])(\d{1,2}))?$/.exec(text);
  if (!m || (m[2] && m[3] && m[2] === m[3])) throw Error("Unreadable amount: " + raw);
  const cents = Number(m[1].replace(/[.,]/g, "")) * 100 + Number((m[4] || "").padEnd(2, "0"));
  if (cents > maximumCents) throw Error("Unreadable amount: " + raw);
  return cents && sign * cents;
}

/**
 * A date as banks write it: 2026-12-31, 31.12.2026, 31.12.26 or 31/12/2026.
 * A moment given with its time zone counts on the day it was in Vienna.
 * @param {string} raw @returns {string} YYYY-MM-DD
 */
export function statementDate(raw) {
  const text = String(raw).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(Z|[+-]\d{2}:?\d{2}|[T ]\d{2}:\d{2}.*)?$/.exec(text);
  const local = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(text);
  const parts = iso
    ? [iso[1], iso[2], iso[3]]
    : local
      ? [local[3].length === 2 ? "20" + local[3] : local[3], local[2].padStart(2, "0"), local[1].padStart(2, "0")]
      : null;
  const date = parts ? parts.join("-") : "";
  // The day itself is checked first: a browser reads 31 February as 3 March.
  const check = new Date(date + "T00:00:00Z");
  if (!parts || Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date) throw Error("Unreadable date: " + raw);
  if (!/[T ]\d{2}:\d{2}(:\d{2}([.,]\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(text)) return date;
  const moment = new Date(text.replace(" ", "T").replace(",", ".").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (Number.isNaN(moment.getTime())) throw Error("Unreadable date: " + raw);
  return today(moment);
}

/**
 * A line's booking date and, where a moment falls on another day in Vienna, the
 * day the bank wrote. The line's mark keeps the written day, so that a line
 * recorded before moments counted on the Vienna day is still recognised.
 * @param {string} raw @returns {{ date: string, written?: string }}
 */
const bookedOn = (raw) => {
  const date = statementDate(raw), written = String(raw).trim().slice(0, 10);
  return /^\d{4}-/.test(written) && written !== date ? { date, written } : { date };
};

/** @param {string} raw @param {(raw: string) => unknown} as */
const reads = (raw, as) => {
  try {
    return as(raw) != null;
  } catch {
    return false;
  }
};
const isDay = (/** @type {string} */ raw) => reads(raw, statementDate);
const isNumber = (/** @type {string} */ raw) => reads(raw, statementCents);
// A number without cents may be anything.
const isAmount = (/** @type {string} */ raw) => /[.,]\d{1,2}(?!\d)/.test(raw) && isNumber(raw);
const isBooked = (/** @type {string[]} */ row) => row.some(isDay) && row.some(isAmount);
const cell = (/** @type {string[]} */ row, /** @type {number | undefined} */ i) => (i == null || i < 0 ? "" : (row[i] ?? "").trim());
const rowText = (/** @type {string[]} */ row) => row.map((each) => each.trim()).filter(Boolean).join(" · ");

/** The rows of a CSV text. strict: a file that is too long or ends inside a quoted field is refused. @param {string} body @param {string} separator */
function rowsWith(body, separator, strict = true) {
  /** @type {string[][]} */
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        field += c;
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === separator) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
    // Rows that are no lines are told apart later; here a file that is far too long ends.
    if (strict && rows.length > 2 * statementLimit) throw tooLong();
  }
  // A quote left open would have swallowed the lines after it.
  if (strict && quoted) throw Error("The statement ends inside a quoted field.");
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}
/**
 * The rows of a CSV export. The separator is the one that sets days and amounts
 * apart in most of its first lines, else the one the first line uses most;
 * quoted fields may hold separators, quotes and breaks.
 * @param {string} text @returns {string[][]}
 */
export function csvRows(text) {
  const body = text.replace(/^\uFEFF/, ""), start = body.split(/\r?\n/, 60).join("\n"), first = start.split("\n", 1)[0].replace(/"[^"]*"/g, "");
  const [{ separator }] = [";", ",", "\t"]
    .map((separator) => ({ separator, booked: rowsWith(start, separator, false).filter(isBooked).length, cells: first.split(separator).length }))
    .sort((a, b) => b.booked - a.booked || b.cells - a.cells);
  return rowsWith(body, separator);
}

// What ELBA writes into its one text, each followed by a colon.
const elbaWords = ("Kartenzahlung mit Kartenfolge-Nr.|Urspr. Zahlungspflichtigenkennung|IBAN Transaktionsteilnehmer|BIC Transaktionsteilnehmer|IBAN Zahlungsempfänger|BIC Zahlungsempfänger|" +
  "Urspr. Zahlungspflichtige|Auftraggeberreferenz|Zahlungspflichtigenkennung|Empfänger-Kennung|IBAN Auftraggeber|BIC Auftraggeber|IBAN Empfänger|BIC Empfänger|Verwendungszweck|Zahlungsreferenz|" +
  "Originalbetrag|Auftraggeber|Zahlungsempfänger|Urspr. Empfänger|Entgeltzeile|Empfänger|Mandat").split("|");
// Who it is, the account and the reference stand under one of these, the first that says something counts.
const elbaSays = {
  party: "Auftraggeber|Empfänger|Zahlungsempfänger|Urspr. Zahlungspflichtige|Urspr. Empfänger".split("|"),
  iban: "IBAN Auftraggeber|IBAN Empfänger|IBAN Zahlungsempfänger|IBAN Transaktionsteilnehmer".split("|"),
  reference: "Zahlungsreferenz|Auftraggeberreferenz".split("|"),
};
const elbaParts = new RegExp("(?<!\\S)(" + elbaWords.join("|").replaceAll(".", "\\.") + ")\\s*:\\s*");
/**
 * What the one text of a line says, as ELBA and easybank put all into it; another text stays whole.
 * @param {string} raw @returns {{ text: string, party?: string, iban?: string, reference?: string }}
 */
export function textParts(raw) {
  const [before, ...parts] = raw.split(elbaParts), /** @type {Record<string, string>} */ said = {};
  for (let i = 0; i < parts.length; i += 2) said[parts[i]] ||= parts[i + 1].trim();
  if (parts.length) {
    const any = (/** @type {string[]} */ names) => names.map((name) => said[name]).find(Boolean) || "", reference = any(elbaSays.reference);
    return { text: [before.trim(), said.Verwendungszweck].filter(Boolean).join(" ") || reference || raw, party: any(elbaSays.party), iban: plainIBAN(any(elbaSays.iban)), reference };
  }
  // "Spende Herbstfest FE/000012345 GIBAATWWXXX AT61... Eva Muster": the purpose, the bank's number, the account and whose it is.
  const [, purpose = "", , account = "", party = ""] = /^(.*?)\s*(?<![A-Z\d])([A-Z]{2}\/\d{9})\s+(?:[A-Z]{6}[A-Z\d]{2,5}\s+)?([A-Z]{2}\d{2}[A-Z\d]{11,30}|\d{5}\s+\d{5,11})\s+(\S.*)$/s.exec(raw) || [];
  return party ? { text: purpose || raw, party: party.trim(), iban: possibleIBAN(account) ? account : "" } : { text: raw };
}

/**
 * Statement lines from CSV rows with the columns found or named. An amount
 * column, or a credit and a debit column. A row without a day, such as a
 * closing balance, is none: it is added to the ones left out.
 * @param {string[][]} rows @param {Mapping} map @param {{ first?: number, left?: string[] }} [options] first: the first row below the names
 * @returns {StatementLine[]}
 */
export function csvLines(rows, map, { first = 1, left = [] } = {}) {
  const dated = rows.some((r, i) => i >= first && /\d/.test(cell(r, map.date)));
  return rows.flatMap((r, i) => {
    if (i < first) return [];
    if (dated && !/\d/.test(cell(r, map.date))) {
      left.push(rowText(r));
      return [];
    }
    const where = " in line " + (i + 1);
    try {
      // A line in another currency would be posted as euros.
      const currency = cell(r, map.currency).toUpperCase();
      if (currency && currency !== "EUR" && currency !== "€") throw Error("Only amounts in EUR can be read: " + currency);
      const credit = cell(r, map.credit), debit = cell(r, map.debit);
      // A bank may write 0,00 in the column of the other direction: the line
      // is what came in less what went out.
      const side = (/** @type {string} */ text) => (text ? Math.abs(statementCents(text)) : 0);
      const cents =
        map.amount >= 0 ? statementCents(cell(r, map.amount)) : credit || debit ? side(credit) - side(debit) : statementCents("");
      const said = {
        text: [map.text, ...(map.more || [])].map((c) => cell(r, c)).filter(Boolean).join(" "), party: cell(r, cents > 0 && (map.sender ?? -1) >= 0 ? map.sender : map.party),
        iban: cell(r, map.iban).replace(/\s/g, "").toUpperCase(), reference: cell(r, map.reference),
      };
      // What has a column of its own counts before what the text says of it.
      const parts = textParts(said.text);
      // Counted from the names; the first line of a file without them comes last, as 0 is no line.
      const line = { n: i || rows.length, ...bookedOn(cell(r, map.date)), cents, bankRef: "", ...said };
      return [parts.party == null ? line : { ...line, text: parts.text, party: said.party || parts.party, iban: said.iban || parts.iban || "", reference: said.reference || parts.reference || "", said }];
    } catch (err) {
      throw Error(err.message + where, { cause: err });
    }
  });
}

/**
 * Statement lines from a CAMT.053 document. Only booked entries count; an
 * entry with several transactions reads as one line with their texts. A line
 * keeps the number of its entry in the file, whatever is left out before it.
 * @param {Document} doc @returns {StatementLine[]}
 */
export function camtLines(doc) {
  const all = (/** @type {Element | Document} */ node, /** @type {string} */ name) => [...node.getElementsByTagNameNS("*", name)];
  const one = (/** @type {Element | Document | undefined} */ node, /** @type {string[]} */ ...path) => {
    let at = node;
    for (const name of path) at = at && all(at, name)[0];
    return at ? (at.textContent || "").trim() : "";
  };
  if (doc.getElementsByTagName("parsererror").length || !all(doc, "BkToCstmrStmt").length)
    throw Error("This is no CAMT.053 bank statement.");
  // A file may hold statements of several accounts; their lines would all be
  // booked on the one account chosen, so such a file is refused. Each
  // statement names its account in its own Acct, before its entries: by IBAN,
  // or by another number with its scheme and issuer, all of which count.
  const child = (/** @type {Element | undefined} */ node, /** @type {string} */ name) => node && [...node.children].find((c) => c.localName === name);
  const accounts = new Set(
    all(doc, "Stmt").map((st) => {
      const id = child(child(st, "Acct"), "Id");
      return id ? all(id, "*").filter((e) => !e.children.length).map((e) => e.localName + "=" + (e.textContent || "").trim().toUpperCase()).join("|") : "";
    }),
  );
  if (accounts.size > 1) throw Error("The file holds statements of several accounts. Export one account per file.");
  const entries = all(doc, "Ntry");
  if (entries.length > statementLimit) throw tooLong();
  return entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => {
      const status = one(e, "Sts");
      return !status || /^BOOK/.test(status);
    })
    .map(({ e, i }) => {
      // The entry's own amount and direction, not those of one transaction in it.
      const direction = (child(e, "CdtDbtInd")?.textContent || "").trim(), credit = direction === "CRDT";
      if (!credit && direction !== "DBIT") throw Error("Entry " + (i + 1) + " does not say whether money came in or went out.");
      const amount = child(e, "Amt");
      const currency = amount?.getAttribute("Ccy");
      if (currency && currency !== "EUR") throw Error("Only statements in EUR can be read; entry " + (i + 1) + " is in " + currency + ".");
      const cents = statementCents((amount?.textContent || "").trim());
      const counter = credit ? ["Dbtr", "DbtrAcct"] : ["Cdtr", "CdtrAcct"];
      const party = all(e, counter[0])[0];
      return {
        n: i + 1,
        ...bookedOn(one(e, "BookgDt", "Dt") || one(e, "BookgDt", "DtTm") || one(e, "ValDt", "Dt")),
        cents: credit ? Math.abs(cents) : -Math.abs(cents),
        text: [...all(e, "Ustrd").map((u) => (u.textContent || "").trim()), one(e, "AddtlNtryInf")].filter(Boolean).join(" ").slice(0, 300),
        reference: one(e, "CdtrRefInf", "Ref") || one(e, "EndToEndId").replace(/^NOTPROVIDED$/, ""),
        party: party ? one(party, "Nm") : "",
        iban: one(all(e, counter[1])[0], "IBAN").toUpperCase(),
        // Banks write this word where they have no reference.
        bankRef: one(e, "AcctSvcrRef").replace(/^NOTPROVIDED$/i, ""),
      };
    });
}

// Header words banks use for each column, in German and English. Where several columns fit, the first wording counts.
const whole = (/** @type {string} */ words) => new RegExp("^(?:" + words + ")$", "i");
const ofAccount = /iban|konto(?!inhaber)|bic|blz|bankleitzahl|nummer|kennung|referenz/i;
const payer = /^(?:auftraggeber|zahlungspflichtige|absender|payer)/i, payee = /^(?:(?:zahlungs)?empf(?:ä|ae)nger|beg(?:ü|ue)nstigte|payee)/i;
const headerWords = /** @type {const} */ ([
  ["date", [whole("buchungs-?(?:datum|tag)|buchung|datum|(?:booking ?|transaction ?)?date"), /^(?:valuta|wertstellung|value ?date)/i]],
  ["amount", [whole("(?:betrag|umsatz|amount)(?: in)? ?\\(?(?:eur|€)?\\)?")]],
  ["credit", [whole("haben|gutschrift(?:en)?|credit|eingang")]],
  ["debit", [whole("soll|lastschrift(?:en)?|belastung(?:en)?|debit|ausgang")]],
  ["text", [whole("verwendungszweck|zahlungsgrund|buchungs-?(?:info|information|details)|purpose"), whole("(?:buchungs|umsatz)?-?text|beschreibung|description")]],
  ["party", [/^(?:name|partner|gegenpartei|counterparty)/i, payee, payer]],
  ["iban", [/iban/i]],
  ["reference", [/^(?:zahlungsreferenz|referenz|reference|kundenreferenz|end-to-end)/i]],
  ["currency", [whole("w(?:ä|ae)hrung|currency|whg\\.?|ccy")]],
]);
/**
 * The columns a CSV header names; a column not found is -1.
 * @param {string[]} header @returns {Mapping}
 */
export function guessMapping(header) {
  const map = /** @type {Record<string, number>} */ ({}), names = header.map((h) => h.trim());
  const column = (/** @type {RegExp} */ words, /** @type {string} */ field) =>
    names.findIndex((name, i) => words.test(name) && !(field === "party" && ofAccount.test(name)) && !/auftragskonto/i.test(name) && !Object.values(map).includes(i));
  for (const [field, wordings] of headerWords) map[field] = wordings.map((words) => column(words, field)).find((i) => i >= 0) ?? -1;
  // Payer and payee in two columns: who it is depends on the direction. "Auftraggeber/Empfänger" is one for both.
  const sender = payee.test(names[map.party]) ? column(payer, "party") : -1;
  return /** @type {Mapping} */ (/** @type {unknown} */ (sender >= 0 ? { ...map, sender } : map));
}
/**
 * Which columns say what came in and what went out. Each way to read them is tried: one column, with signs or for what went out only, or one for each
 * direction. What is left of the figures has to be the running balance. If the ways that fit do not say the same of every line, it is not clear: -1.
 * @param {string[][]} columns @param {number[]} numbers the columns with numbers @returns {{ amount: number, credit: number, debit: number }}
 */
function moneyColumns(columns, numbers) {
  const none = { amount: -1, credit: -1, debit: -1 }, cents = columns.map((each) => each.map((raw) => (isNumber(raw) ? statementCents(raw) : 0)));
  // A number with neither cents nor a sign may be anything, such as the statement's own.
  const figures = numbers.filter((i) => columns[i].some((raw) => isAmount(raw) || /[-+−–(]/.test(raw)));
  const plain = (/** @type {number[]} */ each) => each.every((v) => v >= 0), less = (/** @type {number[]} */ each) => each.map((v) => -v);
  const ways = numbers.flatMap((i) => [
    { map: { ...none, amount: i }, moved: cents[i] },
    ...(plain(cents[i]) ? [{ map: { ...none, debit: i }, moved: less(cents[i]) }] : []),
    // What went out may have a minus there or none. No line has both.
    ...numbers.filter((j) => j !== i).map((j) => ({ map: { ...none, credit: i, debit: j }, out: plain(cents[j]) ? cents[j] : less(cents[j]) }))
      .filter(({ out }) => plain(cents[i]) && plain(out) && !out.some((v, k) => v && cents[i][k])).map(({ map, out }) => ({ map, moved: cents[i].map((v, k) => v - out[k]) })),
  ]);
  // A balance stands in each line, with the latest line last or first.
  const isBalance = (/** @type {number} */ i, /** @type {number[]} */ moved) => {
    const follows = (/** @type {number} */ by) => cents[i].every((v, k) => !(k - by in moved) || v - cents[i][k - by] === moved[k]);
    return columns[i].every(isNumber) && (follows(1) || follows(-1));
  };
  // Without one, nearly every line has its amount. That all of it went out without a minus is possible where another column may say so: an empty one, one
  // with "S" and "H", or a balance without cents.
  const tells = (/** @type {number} */ i, /** @type {number[]} */ moved) => columns[i].every((raw) => /^(?:[SH+-]|[CD]R?|Soll|Haben)?$/i.test(raw)) || isBalance(i, moved);
  const fitting = ways.map(({ map, moved }) => {
    const own = [map.amount, map.credit, map.debit].filter((i) => i >= 0);
    return { map, moved, own, filled: moved.filter((_, k) => own.some((i) => columns[i][k])).length };
  }).filter(({ map, moved, own, filled }) => {
    const rest = figures.filter((i) => !own.includes(i));
    if (rest.length) return rest.every((i) => isBalance(i, moved));
    return figures.length > 0 && filled >= 0.9 * moved.length && (own[0] !== map.debit || columns.some((_, i) => i !== map.debit && tells(i, moved)));
  });
  // Where they agree, the one that has an amount in the most lines: one of 0,00 may stand in the column that is empty otherwise.
  fitting.sort((a, b) => b.filled - a.filled);
  return fitting.length && fitting.every(({ moved }) => String(moved) === String(fitting[0].moved)) ? fitting[0].map : none;
}
/**
 * The columns by what stands in them in the rows with a day and a number: the first day, the amount or the money that came in and went out,
 * the words. What is not clear stays -1.
 * @param {string[][]} rows @returns {Mapping}
 */
export function mappingByContent(rows) {
  const lines = rows.filter((r) => r.some(isDay) && r.some(isNumber)), columns = Array.from({ length: Math.max(0, ...lines.map((r) => r.length)) }, (_, i) => lines.map((r) => cell(r, i)));
  // Nearly all that stands in a column, as a last line may say something else.
  const has = (/** @type {number} */ i, /** @type {(raw: string) => boolean} */ test, share = 0.9) => {
    const full = columns[i].filter(Boolean);
    return full.length > 0 && full.filter(test).length >= share * full.length;
  };
  const among = (/** @type {(i: number) => boolean} */ test) => [...columns.keys()].filter(test);
  const days = among((i) => has(i, isDay)), numbers = among((i) => !days.includes(i) && has(i, isNumber));
  const { amount, credit, debit } = moneyColumns(columns, numbers);
  const currency = among((i) => has(i, (raw) => /^[A-Z]{3}$/.test(raw)))[0] ?? -1;
  // The brigade's own account is the same in every line.
  const accounts = among((i) => has(i, possibleIBAN)), iban = accounts.find((i) => new Set(columns[i].filter(Boolean)).size > 1) ?? -1;
  const length = (/** @type {number} */ i) => columns[i].join("").length;
  const [text = -1, ...more] = among((i) => ![...days, ...numbers, ...accounts, currency].includes(i) && has(i, (raw) => /\p{L}{3}/u.test(raw), 0.5)).sort((a, b) => length(b) - length(a));
  return { date: days[0] ?? -1, amount, credit, debit, text, party: -1, iban, reference: -1, currency, more: more.sort((a, b) => a - b) };
}
/** @param {Mapping} map @returns {boolean} */
export const readableMapping = (map) => map.date >= 0 && (map.amount >= 0 || (map.credit ?? -1) >= 0 || (map.debit ?? -1) >= 0);

/**
 * A file's text: UTF-8, UTF-16 with its mark, or Windows-1252 as many banks still write.
 * @param {Uint8Array} bytes @returns {string}
 */
export function statementText(bytes) {
  const [a, b] = bytes, wide = a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : "";
  if (wide) return new TextDecoder(wide).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * Which row of a file without names that are known is its first line: the first with a day and a figure where the
 * mapping has them, or while that is not clear, the first with a day. An amount may be written without cents, so a file
 * can begin with a line that only the mapping tells.
 * @param {string[][]} rows @param {Mapping} map
 */
function firstLine(rows, map) {
  const amounts = [map.amount, map.credit, map.debit];
  const found = rows.findIndex((r) => (readableMapping(map) ? isDay(cell(r, map.date)) && amounts.some((i) => /\d/.test(cell(r, i))) : r.some(isDay)));
  return found >= 0 ? found : 1;
}
/**
 * A statement file's lines. A CSV whose columns are not clear, or with a
 * mapping that is not complete, gives its columns and no lines yet.
 * @param {Uint8Array} bytes @param {string} name @param {Mapping | null} [mapping]
 * @returns {{ lines: StatementLine[] | null, left: string[], columns: { name: string, sample: string }[] | null, mapping: Mapping | null, error: string }}
 *   left: rows that are no lines. columns: their names and what stands below
 */
export function readStatement(bytes, name, mapping = null) {
  const text = statementText(bytes), /** @type {string[]} */ left = [];
  if (/\.xml$/i.test(name) || /^\s*</.test(text)) return { lines: camtLines(camtDocument(text)), left, columns: null, mapping: null, error: "" };
  // The names stand in the first of the top rows that names a day and an amount, else right above the first line, if anywhere.
  const rows = csvRows(text), named = rows.slice(0, 30).findIndex((r) => !isBooked(r) && readableMapping(guessMapping(r)));
  const map = mapping || (named >= 0 ? guessMapping(rows[named]) : mappingByContent(rows));
  const first = named >= 0 ? named + 1 : firstLine(rows, map);
  const columns = Array.from({ length: Math.max(0, ...rows.map((r) => r.length)) }, (_, i) => ({ name: cell(rows[first - 1] || [], i), sample: cell(rows.slice(first).find((r) => cell(r, i)) || [], i) }));
  if (!readableMapping(map)) return { lines: null, left, columns, mapping: map, error: "" };
  // What stands above the first line is shown unless it can only be their names: no row is dropped without a word.
  if (named < 0) left.push(...rows.slice(0, first).filter((r, i) => i < first - 1 || r.some((each) => /\d/.test(each))).map(rowText));
  let lines;
  // A column that does not read, guessed or chosen, keeps the file and its
  // columns, so that other columns can be chosen.
  try {
    lines = csvLines(rows, map, { first, left });
  } catch (err) {
    return { lines: null, left, columns, mapping: map, error: err instanceof Error ? err.message : String(err) };
  }
  if (lines.length > statementLimit) throw tooLong();
  return { lines, left, columns, mapping: map, error: "" };
}

/**
 * Whether a recorded mark is only the word a bank writes for a missing
 * reference, as marks took it over before. It names no line, so its booking may
 * still be the one a line stands for. A bank's own reference may end in the
 * word, so nothing but the ID of the account its line was read for may precede
 * it. A match names that account, as the server compares it. An imported booking
 * may have moved and the account be deleted since, so there any ID may stand.
 * @param {string | undefined} mark @param {string} [account]
 */
export const emptyMark = (mark, account) => {
  const found = /^ref:(?:(.+):)?NOTPROVIDED$/i.exec(mark || "");
  if (!found) return false;
  const before = found[1] || "";
  return account === undefined ? /^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i.test(before) : before === account;
};

/**
 * What each line is known by across statements: a digest of all the bank says of it, and how often the same came before it in the
 * file. A later statement that covers the same days marks it alike, whatever else stands in it. Where the cashbook keeps accounts,
 * the account is part of it: the same transfer on two accounts is two lines. The line is recorded under the first mark. The others
 * are those it may bear from before: without the account, and by the bank's own reference from when statements were read among the
 * imports, which told only the first line of a file that had it.
 * @param {StatementLine[]} lines @param {string} [account] @returns {Promise<string[][]>}
 */
export async function lineMarks(lines, account = "") {
  const seen = new Map(), times = (/** @type {string} */ what) => seen.set(what, (seen.get(what) || 0) + 1).get(what), shared = new Map();
  for (const { bankRef } of lines) shared.set(bankRef, shared.has(bankRef));
  return Promise.all(lines.map((line) => {
    const { text, party, iban, reference } = line.said || line, ref = line.bankRef, told = [line.written || line.date, line.cents, text, party, iban, reference, ...(ref ? [ref] : [])];
    const digests = (account ? [[account, ...told], told] : [told]).map(async (each) => {
      const plain = JSON.stringify(each), digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plain + "|" + times(plain)));
      return "line:" + Array.from(new Uint8Array(digest).slice(0, 16), (v) => v.toString(16).padStart(2, "0")).join("");
    });
    return Promise.all([...digests, ...(ref && !shared.get(ref) ? [...(account ? ["ref:" + account + ":" + ref] : []), "ref:" + ref] : [])]);
  }));
}
