// @ts-check
// Reads a bank statement into lines and finds the bookings they stand for.
//   - CAMT.053 (ISO 20022) comes as an XML document from the browser's own
//     parser, which resolves no external entities; any version of the schema
//     reads, as elements are found by their local names.
//   - A CSV export reads with the columns the user names, as banks differ.
// A line's amount is in cents, positive for money received and negative for
// money paid; its date is the booking date as YYYY-MM-DD.
import { outgoing, today } from "./domain.js";

// The bookings that move money and can stand on a bank statement: not claims,
// openings, counted balances, prices or expenses paid privately.
const bankKinds = new Set(
  "income expense refund deposit deposit-return transfer reimbursement card fee payout cashback presale supply skim return payment donation".split(" "),
);
// Bookings that move money from their account to another one (To), as the
// account balances count them.
const twoSided = new Set(["transfer", "return", "supply", "skim", "payout", "cashback"]);
/**
 * Whether a booking brings money onto the account. On a selected account, a
 * booking between two accounts counts by the side the account is on; without
 * one a transfer brings none. Others count by their kind.
 * @param {Booking} b @param {string} [account] @returns {boolean}
 */
export const bankInflow = (b, account) =>
  b.Kind === "transfer" || (!!account && twoSided.has(b.Kind))
    ? !!account && b.Data.To === account
    : !outgoing(/** @type {any} */ (b));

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
 * @typedef {{ n: number, date: string, cents: number, text: string, reference: string, party: string, iban: string, bankRef: string, written?: string }} StatementLine
 * @typedef {{ ID: string, Kind: string, Data: { Date?: string, Amount?: number, Label?: string, Reference?: string, Method?: string, Account?: string, To?: string, Fields?: Record<string, string> } }} Booking
 * @typedef {{ date: number, amount: number, text?: number, reference?: number, party?: number, iban?: number, credit?: number, debit?: number, currency?: number }} Mapping
 */

/** The most lines one statement may bring. */
export const statementLimit = 2000;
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
  let text = String(raw).replace(/[\s\u00a0'€]|EUR/g, "");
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

/**
 * The rows of a CSV export. The separator is whichever of ; , or tab the
 * first line uses most; quoted fields may hold separators, quotes and breaks.
 * @param {string} text @returns {string[][]}
 */
export function csvRows(text) {
  const body = text.replace(/^\uFEFF/, "");
  const first = body.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, "");
  const separator = [";", ",", "\t"].map((s) => [s, first.split(s).length]).sort((a, b) => Number(b[1]) - Number(a[1]))[0][0];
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
    if (rows.length > statementLimit + 1) throw Error("The statement has more than " + statementLimit + " lines.");
  }
  // A quote left open would have swallowed the lines after it.
  if (quoted) throw Error("The statement ends inside a quoted field.");
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

/**
 * Statement lines from CSV rows with the columns the user named; the first
 * row is the header. An amount column, or a credit and a debit column.
 * @param {string[][]} rows @param {Mapping} map @returns {StatementLine[]}
 */
export function csvLines(rows, map) {
  const cell = (/** @type {string[]} */ r, /** @type {number | undefined} */ i) => (i == null || i < 0 ? "" : (r[i] ?? "").trim());
  return rows.slice(1).map((r, i) => {
    const where = " in line " + (i + 2);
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
      return {
        n: i + 1,
        ...bookedOn(cell(r, map.date)),
        cents,
        text: cell(r, map.text),
        reference: cell(r, map.reference),
        party: cell(r, map.party),
        iban: cell(r, map.iban).replace(/\s/g, "").toUpperCase(),
        bankRef: "",
      };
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
  if (entries.length > statementLimit) throw Error("The statement has more than " + statementLimit + " lines.");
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

/**
 * For each line the bookings it may stand for: same amount and direction,
 * booked within the given days on the statement's account (without
 * accounts, any booking not paid in cash), not taken by another line. A booking whose
 * reference or receipt number appears in the line's text or reference comes
 * first, then the nearest date. A line is proposed as matched to the one
 * candidate it names, or to the only candidate on its day when it names no
 * other booking, as a second payment of one invoice would.
 * @param {StatementLine[]} lines @param {Booking[]} bookings
 * @param {{ days?: number, taken?: Set<string>, account?: string }} [options]
 * @returns {{ line: StatementLine, candidates: Booking[], proposed: Booking | null }[]}
 */
export function matchLines(lines, bookings, { days = 7, taken = new Set(), account = "" } = {}) {
  const used = new Set(taken);
  const day = (/** @type {string} */ d) => Date.parse(d + "T00:00:00Z") / 86400000;
  const named = (/** @type {StatementLine} */ l, /** @type {Booking} */ b) => {
    const said = (l.text + " " + l.reference).toLowerCase();
    return [b.Data.Reference, b.Data.Fields?.receipt].some((r) => r && String(r).length >= 3 && said.includes(String(r).toLowerCase()));
  };
  return lines.map((line) => {
    const candidates = bookings
      .filter(
        (b) =>
          !used.has(b.ID) &&
          bankKinds.has(b.Kind) &&
          (account ? b.Data.Account === account || (twoSided.has(b.Kind) && b.Data.To === account) : b.Data.Method !== "Bar") &&
          b.Data.Amount === Math.abs(line.cents) &&
          bankInflow(b, account) === line.cents > 0 &&
          !!b.Data.Date &&
          Math.abs(day(b.Data.Date) - day(line.date)) <= days,
      )
      .sort(
        (a, b) =>
          Number(named(line, b)) - Number(named(line, a)) ||
          Math.abs(day(a.Data.Date || "") - day(line.date)) - Math.abs(day(b.Data.Date || "") - day(line.date)) ||
          a.ID.localeCompare(b.ID),
      );
    const first = candidates[0];
    const sure =
      !!first &&
      (named(line, first)
        ? !candidates[1] || !named(line, candidates[1])
        : candidates.length === 1 && first.Data.Date === line.date && !bookings.some((b) => named(line, b)));
    if (sure) used.add(first.ID);
    return { line, candidates, proposed: sure ? first : null };
  });
}

// Header words banks use for each column, in German and English.
const headerWords = /** @type {const} */ ([
  ["date", /^(buchungs(datum|tag)|datum|date|booking ?date|transaction ?date)$/i],
  ["amount", /^(betrag|amount|umsatz|betrag \(eur\)|betrag eur)$/i],
  ["credit", /^(haben|gutschrift|credit|eingang)$/i],
  ["debit", /^(soll|lastschrift|debit|ausgang)$/i],
  ["text", /^(verwendungszweck|buchungstext|text|purpose|description|beschreibung|zahlungsgrund)$/i],
  ["party", /^(name|auftraggeber|empfänger|zahlungspflichtiger|partner(name)?|counterparty|payee|payer)/i],
  ["iban", /iban/i],
  ["reference", /^(zahlungsreferenz|referenz|reference|kundenreferenz|end-to-end)/i],
  ["currency", /^(währung|waehrung|currency|whg\.?|ccy)$/i],
]);
/**
 * The columns a CSV header names; a column not found is -1.
 * @param {string[]} header @returns {Mapping}
 */
export function guessMapping(header) {
  const map = /** @type {Record<string, number>} */ ({});
  for (const [field, words] of headerWords) map[field] = header.findIndex((h, i) => words.test(h.trim()) && !Object.values(map).includes(i));
  // A value date only stands in when there is no booking date.
  if (map.date < 0) map.date = header.findIndex((h) => /^(valuta|wertstellung|value ?date)/i.test(h.trim()));
  return /** @type {Mapping} */ (map);
}
/** @param {Mapping} map @returns {boolean} */
export const readableMapping = (map) => map.date >= 0 && (map.amount >= 0 || (map.credit ?? -1) >= 0 || (map.debit ?? -1) >= 0);

/**
 * A file's text: UTF-8, or Windows-1252 as many banks still write.
 * @param {Uint8Array} bytes @returns {string}
 */
export function statementText(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * A statement file's lines. A CSV without readable column names, or with a
 * mapping that is not complete, gives its header and no lines yet.
 * @param {Uint8Array} bytes @param {string} name @param {Mapping | null} [mapping]
 * @returns {{ lines: StatementLine[] | null, header: string[] | null, mapping: Mapping | null, error: string }}
 */
export function readStatement(bytes, name, mapping = null) {
  const text = statementText(bytes);
  if (/\.xml$/i.test(name) || /^\s*</.test(text)) return { lines: camtLines(camtDocument(text)), header: null, mapping: null, error: "" };
  const rows = csvRows(text).filter((r) => r.some((cell) => cell.trim()));
  if (rows.length - 1 > statementLimit) throw Error("The statement has more than " + statementLimit + " lines.");
  const header = rows[0] || [];
  const map = mapping || guessMapping(header);
  if (!readableMapping(map)) return { lines: null, header, mapping: map, error: "" };
  // A column that does not read, guessed or chosen, keeps the file and its
  // columns, so that other columns can be chosen.
  try {
    return { lines: csvLines(rows, map), header, mapping: map, error: "" };
  } catch (err) {
    return { lines: null, header, mapping: map, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Text cut to at most the given number of characters, as the server counts them.
 * @param {string} text @param {number} most @returns {string}
 */
export const clipText = (text, most) => [...text].slice(0, most).join("");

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
 * Each line's mark across statements: the bank's own reference, or else its
 * date, amount, texts and how often the same line came before it in the
 * file, so that a later statement covering the same days marks it alike.
 * Where the cashbook keeps accounts, the account is part of the mark: the
 * same transfer on two accounts is two lines.
 * @param {StatementLine[]} lines @param {string} [account] @returns {Promise<string[]>}
 */
export async function lineMarks(lines, account = "") {
  const seen = new Map();
  return Promise.all(
    lines.map(async (l) => {
      if (l.bankRef) return "ref:" + (account ? account + ":" : "") + l.bankRef;
      const fields = [l.written || l.date, l.cents, l.text, l.party, l.iban, l.reference];
      const plain = JSON.stringify(account ? [account, ...fields] : fields);
      const k = (seen.get(plain) || 0) + 1;
      seen.set(plain, k);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plain + "|" + k));
      return "line:" + Array.from(new Uint8Array(digest).slice(0, 16), (v) => v.toString(16).padStart(2, "0")).join("");
    }),
  );
}

/**
 * @typedef {{ source: string, row: number, label: string, date: string, kind: string, amount: number,
 *   raw: string, status: string, blocked: boolean, bank: StatementLine & { mark: string, account: string, legacy?: string } }} StatementRow
 */
/**
 * Review rows for the import from a statement's lines: income for money
 * received, an expense for money paid. A line outside the fiscal year, one
 * already recorded from another statement and the second of two lines with
 * one mark are held back.
 * @param {StatementLine[]} lines @param {string[]} marks @param {string} source the file's SHA-256
 * A line recorded before the cashbook kept accounts carries its mark without
 * the account; `legacy` holds those marks, so such a line is still found.
 * Each line keeps the account its mark was made for, which is the one a
 * decision on it is recorded under.
 * @param {{ from: string, to: string, recorded: Set<string>, legacy?: string[], account?: string }} context
 * @returns {StatementRow[]}
 */
export function statementRows(lines, marks, source, { from, to, recorded, legacy, account = "" }) {
  const first = new Map();
  marks.forEach((mark, i) => first.has(mark) || first.set(mark, i));
  return lines.map((line, i) => {
    const mark = marks[i];
    const status = (from && line.date < from) || (to && line.date > to)
      ? "Outside this fiscal year"
      : recorded.has(mark) || (!!legacy?.[i] && recorded.has(legacy[i]))
        ? "Already recorded from another statement"
        : first.get(mark) !== i
          ? "Twice in this statement"
          : "Ready for review";
    const said = [line.party, line.text || line.reference].filter(Boolean).join(" · ");
    return {
      source,
      row: line.n,
      label: clipText(said || "Bank statement line " + line.n, 200),
      date: line.date,
      kind: line.cents > 0 ? "income" : "expense",
      amount: Math.abs(line.cents),
      raw: (line.cents / 100).toFixed(2),
      status,
      blocked: status !== "Ready for review",
      bank: { ...line, mark, account, ...(legacy?.[i] ? { legacy: legacy[i] } : {}) },
    };
  });
}
