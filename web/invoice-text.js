// @ts-check
// What an incoming invoice says of itself, by the code a banking app scans ("Zahlen mit Code", EPC069-12) and by the text
// of its PDF: whom to pay and how much, its number and day, and the day it is due. It fills in a form that a person
// compares, so only what is said for sure is taken; where two places of the invoice disagree, neither is.
import { today } from "./domain.js";
import { ibansIn, plainIBAN, possibleIBAN } from "./iban.js";

/** named: whether the number is said to be the invoice's. @typedef {{ payee: string, iban: string, cents: number, number: string, named: boolean }} PayCode */
/** A piece of text and its place, counted from the upper left corner of its page. @typedef {{ page: number, x: number, y: number, width: number, size: number, text: string }} Word */
/** @typedef {{ x: number, width: number, text: string }} Cell */
/** @typedef {{ page: number, y: number, size: number, words: Word[], cells: Cell[] }} Line */
/** Each list holds what it may be, one entry alone is said for sure. A 0 among the totals is one that is not named, or nothing left to pay. @typedef {{ day: string, due: string, numbers: string[], totals: number[], ibans: string[] }} InvoiceText */
/** code, text: what it was read from. differs: what the two do not say alike, "iban", "cents" or "number". @typedef {Omit<PayCode, "named"> & { day: string, due: string, code: boolean, text: boolean, differs: string[] }} Invoice */

/** @template T @param {T[]} list @returns {T[]} */
const unique = (list) => [...new Set(list)];
/** The one a list agrees on. @template T @param {T[]} list @returns {T | undefined} */
const only = (list) => (new Set(list).size === 1 ? list[0] : undefined);

// A number has a digit. A day, a year or an amount alone is none, nor is one that goes on after a blank or a slash.
const token = String.raw`((?=\S*\d)[\p{L}\d][\p{L}\d./_-]*)(?![\p{L}\d./_-]|\s*/|\s\d+(?![\d.,]))`;
const asNumber = (text = "") => {
  const number = text.replace(/[./_-]{1,9}$/, "");
  return number.length > 40 || /^(?:19|20)\d\d$|^\d{1,2}\.\d{1,2}\.(?:\d\d){1,2}$|^\d+,\d\d$/.test(number) ? "" : number;
};

/** The number in what a transfer is to carry, which often is that number alone, or one for the payment. @param {string} reference */
function numberIn(reference) {
  if (/^\S+$/.test(reference)) return { number: /\d/.test(reference) ? asNumber(reference) : "", named: false };
  const named = new RegExp(String.raw`(?<![\p{L}/])(?:rechnungs?|honorarnote|faktura|beleg|re|rg|invoice)(?:[\s.-]*(?:nr|nummer|no|number)(?!\p{L}))?[\s.:#-]+` + token, "giu");
  const number = only([...reference.matchAll(named)].map((m) => asNumber(m[1])).filter(Boolean)) || "";
  return { number, named: !!number };
}

/** @param {string} text @returns {PayCode | null} null for any other code */
export function payCode(text) {
  const [service, version, , kind, , payee = "", account, money = "", , structured = "", free = ""] = text.split(/\r\n|\r|\n/).map((line) => line.trim());
  if (service !== "BCD" || !/^00[12]$/.test(version) || kind !== "SCT" || !possibleIBAN(account)) return null;
  const [, euros, rest = ""] = /^EUR(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(money) || [];
  // A name in another alphabet's code than the usual one arrives with gaps, and is none to look for.
  return { payee: payee.includes("\ufffd") ? "" : payee.replace(/\s+/g, " "), iban: plainIBAN(account), cents: euros ? Number(euros) * 100 + Number(rest.padEnd(2, "0")) : 0, ...numberIn(structured || free) };
}

/**
 * The pieces of text pdf.js finds on a page (pdf-preview.js), with their places. What does not run from left to right on
 * the upright page, such as a line up its margin, is left out.
 * @param {number} page @param {{ items: any[], view: number[] }} content @returns {Word[]}
 */
export const wordsOn = (page, { items, view: [a, b, c, d, e, f] }) =>
  items.flatMap(({ str, width, transform: [p, q, r, s, x, y] = [1, 0, 0, 1, 0, 0] }) =>
    str?.trim() && a * p + c * q > 10 * Math.abs(b * p + d * q)
      ? [{ page, x: a * x + c * y + e, y: b * x + d * y + f, width, size: Math.hypot(a * r + c * s, b * r + d * s), text: str }] : []);

/** Words on one height make a line; with more than a blank between them they are cells of their own. @param {Word[]} words */
function linesOf(words) {
  /** @type {Line[]} */
  const lines = [];
  for (const word of [...words].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)) {
    const last = lines.at(-1);
    if (last?.page === word.page && word.y - last.y < 0.35 * Math.max(last.size, word.size)) last.words.push(word);
    else lines.push({ page: word.page, y: word.y, size: word.size, words: [word], cells: [] });
  }
  for (const { words: found, size, cells } of lines) {
    for (const { x, width, text } of found.sort((a, b) => a.x - b.x)) {
      const cell = cells.at(-1), gap = cell ? x - cell.x - cell.width : Infinity;
      if (!cell || gap > 0.8 * size) cells.push({ x, width, text });
      else Object.assign(cell, { width: x + width - cell.x, text: cell.text + (gap > 0.15 * size ? " " : "") + text });
    }
    for (const cell of cells) cell.text = cell.text.replace(/\s+/g, " ").trim();
  }
  return lines;
}

/** The cell right below another one, where a table has its captions on top, with its line and what stands there on its left: the cells since the last one with an amount. @param {Line[]} lines @param {number} at @param {Cell} over */
function below(lines, at, over) {
  for (let i = at + 1; i < lines.length && lines[i].page === lines[at].page && lines[i].y - lines[at].y < 3 * lines[at].size; i++) {
    const { cells } = lines[i], n = cells.findIndex((c) => c.x < over.x + over.width && c.x + c.width > over.x);
    const left = cells.slice(0, Math.max(0, n)).map((c) => c.text);
    if (n >= 0) return { line: i, text: cells[n].text, left: left.slice(left.findLastIndex(hasAmount) + 1).join(" | ") };
  }
  return { line: at, text: "", left: "" };
}
/** What stands after a caption: in its own cell, in the next one, or alone in the one below. @param {Line[]} lines @param {RegExp} caption @param {string} value @returns {string[]} */
function beside(lines, caption, value) {
  const first = new RegExp("^" + value, "iu"), alone = new RegExp("^" + value + "$", "iu");
  return lines.flatMap(({ cells }, i) => cells.flatMap((cell, j) => [...cell.text.matchAll(caption)].map((m) => {
    const rest = cell.text.slice(m.index + m[0].length).replace(/^[\s:.#–-]+/, "");
    return (rest ? first.exec(rest) : first.exec(cells[j + 1]?.text || "") || alone.exec(below(lines, i, cell).text))?.[1] || "";
  }))).filter(Boolean);
}

const months = ["jän|jan", "feb", "mär|maer", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];
const day = String.raw`(\d{1,2}\.\s?\d{1,2}\.\s?(?:20)?\d\d(?!\d)|\d{1,2}\.?\s?(?:${months.join("|")})\p{L}*\.?\s20\d\d|20\d\d-\d\d-\d\d(?!\d))`;
const onDay = String.raw`(?:(?:am|vom|den|zum|bis|spätestens|längstens)\s)*` + day;
/** @param {string} text a day as written @returns {string} as "2026-12-29", or empty where there is no such day */
function iso(text) {
  const [, d, m, y] = /^(\d{1,2})\.?\s?(\d{1,2}|\p{L}+)\.?\s?(\d{2,4})$/u.exec(text) || [];
  const month = !m ? 0 : /\d/.test(m) ? Number(m) : months.findIndex((name) => new RegExp("^(?:" + name + ")", "i").test(m)) + 1;
  const written = m ? y.padStart(4, "20") + "-" + String(month).padStart(2, "0") + "-" + d.padStart(2, "0") : text, known = new Date(written + "T00:00Z");
  return !isNaN(known.getTime()) && known.toISOString().startsWith(written) ? written : "";
}
/** @param {string} from @param {number} days */
const later = (from, days) => new Date(Date.parse(from + "T00:00Z") + days * 864e5).toISOString().slice(0, 10);

const other = "bestell|auftrag|liefer|angebot|leistung|zeitraum|termin|fällig|zahl";
const dayCaptions = [
  /(?<![\p{L}/-])(?:rechnungs?|re|rg|beleg|ausstellungs|faktura)[\s.-]*datum|datum der (?:rechnung|ausstellung)|ausgestellt|invoice date/giu,
  new RegExp(String.raw`(?<!\p{L})(?:rechnung|honorarnote|faktura)(?:(?!${other}).){0,40}?\s(?=vom\s)|^(?=vom\s)`, "giu"),
  /^datum(?!\p{L}|\s\p{L})/giu,
  new RegExp(String.raw`^(?!.*(?:${other}))\p{L}[\p{L} .-]{2,30},(?=[^,]*20\d\d$)`, "giu"),
];
/** The first caption that names a day decides; where it names two, it says nothing. @param {Line[]} lines @param {string} now */
function dayOf(lines, now) {
  for (const caption of dayCaptions) {
    const days = beside(lines, caption, onDay).map(iso).filter(Boolean), found = only(days);
    if (days.length) return found && found > "2000" && found <= later(now, 7) ? found : "";
  }
  return "";
}

const dueCaption = /(?<!\p{L})(?:fälligkeit(?:sdatum)?|fällig|zahlbar|zahlungs(?:ziel|termin|frist))(?=$|[\s:.])/giu;
const by = String.raw`(?:bis|zum)(?:\s(?:zum|spätestens|längstens))?:?\s`, bare = String.raw`(?:(?:rein )?netto|ohne (?:jeden )?abzug)`;
const until = new RegExp(String.raw`(?<!\p{L})(?:(?:zahlbar|zahlung(?!\p{L})|fällig|überweis|begleich)(?:(?!\d\d?\.\s?\d|\.\s)[^;]){0,90}?\s${by}|(?:zahlbar|fällig)(?:\s\p{L}+)?\sam\s|(?:fälligkeit(?:sdatum)?|zahlungs(?:ziel|termin|frist)):?\s(?:am\s)?)` + day, "giu");
const within = /(?<!\p{L})(?:innerhalb(?: von)?|innert|binnen|zahlungs(?:ziel|frist):?|zahlbar(?: in)?)\s(\d{1,3})\stage?n?(?!\p{L})/giu;
// Said to be without any discount. "01.12. bis 20.12." is when something was done.
const full = new RegExp(String.raw`(?<!\p{L})(?:${bare}\s${by}${day}|(?<!\d\.?\s)${by}${day}\s${bare}(?!\p{L}|[\s:]*(?:\d|€|eur))|(\d{1,3})\stage?n?\s${bare}(?!\p{L}))`, "giu");
// The day for a discount is not the one the whole amount is due on, nor is that of a payment that has come already.
const noDue = /(?<![\d,.])\d(?:,\d+)?\s?%|abz(?:gl|üglich)|skonto|rabatt|erhalten|eingelangt|eingegangen|berücksichtigt|dankend|bezahlt|verbucht/i;
const allows = (/** @type {string} */ said) => !noDue.test(said.replace(/(?:ohne|kein) (?:jeden )?(?:abzug von )?skonto/gi, ""));
// What is said of a day or a period ends with a comma, its sentence or its line, unless the next line goes on with it, and at another one.
const goesOn = String.raw`(?:\p{Ll}|\d+(?:,\d+)?\s?%\s?[Ss]konto\s*(?:[,;.\n]|$))`;
const ends = new RegExp(String.raw`,(?!\d)|;|(?<!gl)\.\s|\n(?!${goesOn})`, "gu"), another = new RegExp(day + String.raw`|\d\stage?n?(?!\p{L})`, "giu");
// Such a period runs from the invoice, or from when it arrives, which is not before its own day. What else it may follow,
// such as a delivery, has a day that nobody knows here.
const after = /(?<!\p{L})(?:ab|nach|seit)\s(?:de[mr]\s)?(\p{L}*)(?:\s(?:der|des|dieser|unserer)\s(\p{L}+))?/giu, itself = /^(?:rechnung|faktur|honorarnote)/i;
const fromItself = (/** @type {string} */ said) =>
  [...said.matchAll(after)].every(([, what, whose = "rechnung"]) => itself.test(what) || (/^(?:ausstell|dat|erhalt|eingang|zugang|zustell)/i.test(what) && itself.test(whose)));
/** @param {Line[]} lines @param {string} from the invoice's own day */
function dueOf(lines, from) {
  const texts = lines.map(({ cells }) => cells.map((c) => c.text).join(" ")), text = texts.join("\n");
  const cuts = [...text.matchAll(ends), ...text.matchAll(another)].map((m) => [m.index, m.index + m[0].length]);
  const before = (/** @type {RegExpExecArray} */ m) => text.slice(Math.max(0, ...cuts.map(([, end]) => (end <= m.index ? end : 0))), m.index);
  const onwards = (/** @type {RegExpExecArray} */ m) => text.slice(m.index, Math.min(text.length, ...cuts.map(([start]) => (start < m.index + m[0].length ? text.length : start))));
  const whole = (/** @type {RegExpExecArray} */ m) => allows(before(m) + onwards(m));
  // In a table the day stands in a line of its own, which says nothing of a discount either.
  const going = texts.map((line) => new RegExp("^" + goesOn, "u").test(line));
  const plain = lines.filter((_, i) => allows([going[i] && texts[i - 1], texts[i], going[i + 1] && texts[i + 1]].filter(Boolean).join(" ")));
  const due = only([
    ...beside(plain, dueCaption, onDay).map(iso),
    ...[...text.matchAll(until)].filter(whole).map((m) => iso(m[1])),
    ...[...text.matchAll(within)].filter((m) => whole(m) && fromItself(before(m) + onwards(m))).map((m) => from && later(from, Number(m[1]))),
    ...[...text.matchAll(full)].filter((m) => allows(onwards(m)) && (!m[3] || fromItself(before(m) + onwards(m)))).map((m) => (m[3] ? from && later(from, Number(m[3])) : iso(m[1] || m[2]))),
  ].filter(Boolean));
  return due && (!from || (due >= from && due <= later(from, 366))) ? due : "";
}

const numberCaptions = [
  /(?<![\p{L}/]|\/\s)(?:rechnungs?|re|rg|beleg|faktura)[\s.-]*(?:nr|nummer|no)(?!\p{L}|\.?\s?\/)|invoice (?:no|number)/giu,
  /(?<!\p{L})(?:rechnung|honorarnote|faktura)(?!\p{L})(?=\s\S*\d)/giu,
  /^(?:nummer|nr\.)/giu,
];
/** @param {Line[]} lines @returns {string[]} */
function numbersOf(lines) {
  for (const [i, caption] of numberCaptions.entries()) {
    // "Rechnung 1. Quartal" is no number.
    const numbers = beside(lines, caption, token).filter((text) => !i || !text.endsWith(".")).map(asNumber).filter(Boolean);
    if (numbers.length) return unique(numbers);
  }
  return [];
}

// The other currencies an invoice may name here. Not every three letters beside an amount are one: "USt" is none.
const currencies = "chf|usd|gbp|czk|kč|huf|ft|pln|zł|sek|dkk|nok|isk|kr|ron|bgn|rsd|bam|try|uah|cad|aud|jpy|cny";
const euro = /€|(?<!\p{L})eur/iu, foreign = new RegExp(String.raw`(?<!\p{L})(?:${currencies})(?!\p{L})|[$£¥]`, "iu");
// A row of amounts, up to the next word but a currency.
const row = new RegExp(String.raw`^(?:(?:eur|${currencies})(?!\p{L})|(?!\p{L}{2}).)*`, "iu");
// Amounts as they are written here. One with a blank before its last thousand cannot be told from two numbers, one below
// zero is nothing to pay, and one in another currency is not what the books need: all of them are left out.
const amount = new RegExp(String.raw`(?<!\d[.,'’]?\s?|[-−–]\s?(?:€|eur)?\s?|(?:${foreign.source})[\s:|]*)(\d{1,3}(?:[.'’]\d{3})+|\d+),(\d\d)(?!\d|\s?[-−–]|\s?%|\s?(?:${foreign.source}))`, "giu");
/** @param {string} text */
const amounts = (text) => [...text.matchAll(amount)].map((m) => Number(m[1].replace(/\D/g, "") + m[2]));
/** Whether an amount stands there, be it one that is nothing to pay. @param {string} text */
const hasAmount = (text) => /\d,\d\d(?!\d|\s?%)/.test(text);
const toPay = /zu (?:be)?zahlen|zu überweisen|(?:zahl|zahlungs|überweisungs)-?betrag|offener (?:rechnungs)?betrag/giu;
const total = /(?:rechnungs|gesamt|end)-?(?:betrag|summe)|brutto|gesamt(?=.*inkl)|(?<!\p{L})total|summe (?:eur|brutto|(?=inkl))/giu;
const sum = /(?<!\p{L})(?:gesamt|summe)/giu;
const partOfIt = /netto|exkl|excl|ohne|zzgl|zuzüglich|skonto|zwischen|übertrag|rabatt|anzahlung|bezahlt|erhalten|(?:ust|mwst|steuer)-?betrag/iu;
// Terms of payment that mean the whole amount, for all their "ohne" and "netto".
const wholeAmount = /(?:ohne|kein) (?:jeden |weiteren )?(?:skonto-?)?abzug(?: von skonto)?|ohne skonto|netto kass[ae]|rein netto/giu;
const saysPart = (/** @type {string} */ said) => partOfIt.test(said.replace(wholeAmount, ""));
const saysLess = (/** @type {string} */ said) => /skonto|rabatt|nachlass|abz(?:gl|üglich)|gutschrift|anzahlung|bezahlt|erhalten/i.test(said.replace(wholeAmount, ""));
// "405,00 netto | 81,00 USt 20 %" names the amounts from behind. In "Netto 405,00 USt 81,00" the words stand before theirs: an amount ends it.
// "USt-IdNr." and "Steuer-Nr." name a company, no tax.
const tax = String.raw`(?:ust|mwst|\p{L}*steuer)(?!\p{L}|[\s.-]*(?:id|nr|nummer))`, rate = String.raw`\d{1,2}(?:,\d+)?\s?%`;
const ofTax = new RegExp(String.raw`(?<!\p{L})${tax}`, "iu"), gross = new RegExp(String.raw`brutto|in[kc]l(?:usive)?|(?<!\p{L})${tax}`, "giu");
// "486,00 netto Kassa" and "100,00 USt-frei" name no part.
const partBehind = new RegExp(String.raw`^(?:(netto)(?!\skass)(?:\D*(\d[\d.'’]*,\d\d)(?:[\s|€]|eur|${rate})*${tax})?|${tax}(?!-?\s?(?:frei|befreit)))`, "iu");
/** @typedef {{ net: boolean, tax: number }} Part the net amount, with the tax where it follows, or the tax itself */
/** @param {string} text right behind an amount @returns {Part | null} */
function partNamed(text) {
  const words = partBehind.exec(text);
  return words && !hasAmount(text.slice(words[0].length)) ? { net: !!words[1], tax: amounts(words[2] || "")[0] || 0 } : null;
}
/** Whether an amount with that name can be a part of a larger one. No tax is above 27 %. @param {number} whole @param {number} cents @param {Part} part */
const partOf = (whole, cents, { net, tax }) => (net ? (tax ? whole === cents + tax : cents < whole && whole <= cents * 1.28) : cents * 4.6 <= whole);
/** Whether it is the tax in an amount at a usual rate. "Brutto inkl. USt 486,00" names a total as well as "486,00 brutto inkl. USt 81,00" a tax. @param {number} whole @param {number} cents */
const taxIn = (whole, cents) => [5, 7, 10, 13, 16, 17, 19, 20, 21, 22, 23, 24, 25, 25.5, 27].some((percent) => Math.abs(cents - (whole * percent) / (100 + percent)) <= 2);
/** Whether one of these taxes and one of the net amounts make the amount up: at a rate up to 20 %, as several of them may come together, or at a usual one above. @param {number} cents @param {number[]} nets @param {Set<number>} taxes */
const madeUp = (cents, nets, taxes) => nets.some((net) => taxes.has(cents - net) && (cents - net) / net > 0.04 && ((cents - net) / net < 0.206 || taxIn(cents, cents - net)));
/**
 * The total among the amounts in a row, the last of which may be named a part of it. Without such a name it is the largest or none: where it is
 * the last one or adds up, and no other of them does so instead. What adds up within the row counts before anything beside it.
 * Where none is said for sure, all of them and a 0.
 * @param {number[]} row @param {Part | null} part @param {(cents: number) => boolean} proven @returns {number[]}
 */
function totalIn(row, part, proven) {
  const last = row[row.length - 1], others = unique(row.slice(0, -1)), most = Math.max(...row);
  if (!others.length) return row;
  const here = unique(row.filter((cents) => madeUp(cents, row, new Set(row)))), sums = here.length ? here : unique(row.filter(proven));
  const wholes = part ? others.filter((whole) => (part.net || others.length === 1 ? partOf(whole, last, part) : others.includes(whole - last)))
    : (last === most ? !sums.length || sums.includes(most) : sums.length === 1 && sums[0] === most) ? [most] : [];
  return wholes.length === 1 ? wholes : [...row, 0];
}
// "Gesamtsumme USt 81,00" names the tax, "Gesamtsumme inkl. USt 486,00" the total.
const taxAlone = new RegExp(String.raw`^(?:-?(?:betrag|summe)|e)?(?:[\s|:.+–-]|(?:der|an|von|davon|darin|enthaltene?)\s)*(?:${rate}\s)?${tax}(?!.*(?:inkl|incl|enth|einschl|frei|pflichtig))`, "iu");
// "120,00 brutto" and "120,00 inkl. 20 % USt" name the whole amount, whatever stands on the left of it.
const wholeBehind = new RegExp(String.raw`^\P{L}*(?:brutto|in[kc]l(?:usive)?[\s.]+(?:${rate}\s)?${tax})`, "iu");
/** What is said before an amount. @param {string} text */
const saidBefore = (text) => text.split(/\d[\d.'’]*,\d\d/)[0];
/** Whether a cell, or what stands on the left of one without words, says of its amount that it is a part of the total: the tax, or what comes without it. @param {{ text: string, left: string }} cell */
function isPart({ text, left }) {
  const at = text.search(/\d[\d.'’]*,\d\d/), said = saidBefore(text), behind = at < 0 ? "" : text.slice(at + row.exec(text.slice(at))[0].length);
  const named = /\p{L}{4}/u.test(said) || ofTax.test(said) || wholeBehind.test(behind), words = named ? said : `${left} ${said}`;
  return saysPart(words) || taxAlone.test(words.replace(/^[\s|]+/, "")) || !!partNamed(behind) || (!hasAmount(behind) && saysPart(behind));
}
/**
 * The amount below a caption, past its parts. Where the column goes on with another, a table lists the prices of its articles, and a caption
 * alone in its line has both. lone: whether caption and amount have their lines for themselves.
 * @param {Line[]} lines @param {number} at @param {Cell} over
 */
function amountBelow(lines, at, over) {
  // A part's caption without an amount in its line stands on top of its own, in a table of all in its column.
  const after = (/** @type {{ line: number }} */ part) => {
    let next = below(lines, part.line, over);
    if (lines[part.line].cells.some((cell) => cell.x >= over.x && hasAmount(cell.text))) return next;
    const width = lines[next.line].cells.length;
    for (let first = true; hasAmount(next.text) && !isPart(next) && (first || (width > 1 && lines[next.line].cells.length === width)); first = false) next = below(lines, next.line, over);
    return next;
  };
  // "inkl. 20 % USt 20,00" is the tax in the amount above it. "120,00 inkl. 20 % USt" is another amount, and so is "brutto inkl. 20 % USt 120,00", which is too much for a tax.
  const taxOf = (/** @type {number} */ whole, /** @type {string} */ text) => ofTax.test(saidBefore(text)) && !(amounts(text)[0] * 4.6 > whole);
  let found = below(lines, at, over), most = 0;
  while (isPart(found) || (most && taxOf(most, found.text))) {
    most = Math.max(most, ...lines[found.line].cells.flatMap((cell) => amounts(cell.text)));
    found = after(found);
  }
  const [whole] = amounts(found.text);
  let next = below(lines, found.line, over);
  while (isPart(next) || taxOf(whole, next.text)) next = after(next);
  const more = hasAmount(next.text) && !/\p{L}{4}/u.test(next.text.replace(gross, "")), lone = lines[at].cells.length + lines[found.line].cells.length === 2;
  // One below zero takes something off the amount above it, and nobody knows what is left.
  return { text: !more ? found.text : lone && amounts(next.text).length ? `${found.text} | ${next.text}` : "", lone };
}
/**
 * The amounts a caption stands for, as they follow each other. firm: named as a total of its own, where "brutto" or a table's heading may
 * stand with each article. A caption alone in its line, above an amount alone in its own, is no table's. under: whether they stand below it.
 * @param {Line[]} lines @param {RegExp} caption @param {(cents: number) => boolean} proven whether net and tax make it up
 * @param {boolean} [table] whether it may stand on top of a table @returns {{ cents: number, firm: boolean, under: boolean }[]}
 */
function amountsNamed(lines, caption, proven, table = true) {
  /** @type {{ cents: number, firm: boolean, under: boolean }[]} */
  const found = [];
  for (const [i, { cells }] of lines.entries())
    for (const [j, cell] of cells.entries())
      for (const m of cell.text.matchAll(caption)) {
        const rest = [cell.text.slice(m.index + m[0].length), ...cells.slice(j + 1).map((c) => c.text)].join(" | ");
        const at = rest.search(/\d[\d.'’]*,\d\d/), upTo = at < 0 ? rest : rest.slice(0, at);
        // What an amount is, is said between it and the one before it.
        if (saysPart(cell.text.slice(0, m.index).split(/\d,\d\d/).at(-1) + m[0] + upTo) || taxAlone.test(at < 0 ? cell.text.slice(m.index + m[0].length) : upTo)) continue;
        // What stands on top of a table has no amount beside it.
        const values = at < 0 ? "" : row.exec(rest.slice(at))[0], part = at < 0 ? null : partNamed(rest.slice(at + values.length));
        const under = at < 0 && table && !foreign.test(rest) && !hasAmount(cell.text) ? amountBelow(lines, i, cell) : null;
        const inRow = amounts(under ? under.text : at < 0 ? "" : upTo + values), [first] = inRow;
        if (!inRow.length) continue;
        // "486,00 brutto (inkl. 81,00 USt)" or "486,00 brutto | 405,00 | 81,00": what follows is a part of the amount before the caption.
        const left = [...cells.slice(0, j).map((c) => c.text), cell.text.slice(0, m.index)].join(" | ");
        const before = /brutto/i.test(m[0]) && /,\d\d(?:[\s|€]|eur)*$/i.test(left) ? amounts(left).at(-1) || 0 : 0;
        const introduced = /(?<!\p{L})(?:inkl|incl|darin|davon|enth|ust|mwst)|steuer/iu.test(upTo) && taxIn(before, first) && !proven(first);
        if (before && (inRow.some((cents, n) => inRow.includes(before - cents, n + 1)) || (inRow.length === 1 && (part ? partOf(before, first, part) : introduced)))) continue;
        const firm = (under ? under.lone : at >= 0) && (!/^brutto/i.test(m[0]) || /^-?\s?(?:betrag|summe)/i.test(upTo));
        // "405,00 netto + 81,00 USt = 486,00": what is a part of a larger amount further on in the line is no total, and the larger one is where a word says so.
        const meant = totalIn(inRow, part, proven), line = amounts(rest), [cents] = meant;
        const wholes = meant.length > 1 ? [] : unique(line.filter((more) => more > cents && (madeUp(more, [cents], new Set(line)) || madeUp(more, line, new Set(meant)))));
        // "1,00 USt | 6,00": a name at the end of its cell is that of the amount before it, which is no total beside a larger one.
        const behind = rest.slice(at + values.length), name = inRow.at(-1) === cents && partBehind.exec(behind)?.[0];
        const ofPart = name && /^\s*\|/.test(behind.slice(name.length)) && line.some((more) => more > cents);
        found.push(...(wholes.length ? (name && wholes.length === 1 ? wholes : [cents, ...wholes, 0]) : ofPart ? [...meant, 0] : meant).map((each) => ({ cents: each, firm, under: !!under })));
      }
  return found;
}
/** @param {Line[]} lines @returns {number[]} */
function totalsOf(lines) {
  const texts = lines.map(({ cells }) => cells.map((c) => c.text).join(" | ")), rows = texts.map(amounts), every = unique(rows.flat());
  if (texts.some((text) => foreign.test(text)) && !texts.some((text) => euro.test(text))) return [];
  // Net amount and tax prove the amount they make up. The prices of two articles do so by chance: the tax is named in its line or alone in the one
  // above, or all three share one.
  // An amount alone in its line, without a word of its own, may have its caption right above it.
  const above = (/** @type {number} */ i) => {
    const bare = rows[i].length === 1 && !/\p{L}{4}/u.test(texts[i]), [over, ...more] = (bare && lines[i - 1]?.cells) || [];
    if (!over || more.length || hasAmount(over.text)) return "";
    const { line, text } = below(lines, i - 1, over);
    return line === i && hasAmount(text) ? over.text : "";
  };
  const named = rows.filter((_, i) => ofTax.test(texts[i]) || taxAlone.test(above(i))), taxes = new Set(named.flat()), closing = new Set(named.filter((row) => row.length === 1).flat());
  const proven = (/** @type {number} */ cents) => madeUp(cents, every, taxes) || rows.some((row) => row.includes(cents) && madeUp(cents, row, new Set(row)));
  const pay = amountsNamed(lines, toPay, proven), all = amountsNamed(lines, total, proven);
  const known = all.length ? all : amountsNamed(lines, sum, proven, false), each = unique(known.map(({ cents }) => cents));
  // What stands below "Zu zahlen" may be the net amount on top of the rest, where a larger total is that much and a tax.
  const over = pay.flatMap(({ cents, under }) => (under ? all.map((one) => one.cents).filter((whole) => whole > cents && taxIn(whole, whole - cents)) : []));
  if (pay.length) return unique([...pay.map(({ cents }) => cents), ...(over.length ? [...over, 0] : [])]);
  // The only one is the total where it is the largest amount. Named only as an article's price may be, it has to add up, or to be named once
  // with nothing below it but its parts.
  const firm = unique(known.filter((one) => one.firm).map(({ cents }) => cents)), [sole] = each, at = rows.findLastIndex((row) => row.includes(sole));
  const last = () => known.length === 1 && rows.every((row, i) => i <= at || !row.length || ofTax.test(texts[i]) || saysPart(texts[i]));
  if (all.length && each.length === 1 && sole === Math.max(...every) && (firm.length || proven(sole) || last())) return each;
  // One beside others or below a larger amount has to add up, and no other may follow it, as one after a discount does. Where two of them do, or
  // may do with a tax that is not named as one, none is said for sure. Named only as an article's price may be, it needs a tax in a line of its
  // own, as it stands below all articles, nothing else that is named as a total, and no larger amount in another line, as where shipping is added.
  const added = each.filter(proven), others = new Set(rows.filter((_, i) => !saysLess(texts[i]) && !saysLess(above(i))).flat());
  const may = (/** @type {number} */ cents) => [...others].some((net) => others.has(cents - net) && taxIn(cents, cents - net));
  const [sure, more] = unique([...added.filter((cents) => firm.includes(cents) || madeUp(cents, every, closing)), ...firm.filter(may)]);
  const larger = () => [...each, ...rows.filter((row) => !row.includes(sure)).flat()].some((cents) => cents > sure);
  if (sure && !more && sure === known.at(-1)?.cents && (firm.length ? firm.includes(sure) : !larger())) return [sure];
  // Then it may be each of them, or an amount without such a caption. A mere sum that does not add up says nothing.
  return all.length || added.length ? unique([...each, ...every.filter(proven), 0]) : [];
}

/** @param {Word[]} words of the whole invoice @param {string} [now] today @returns {InvoiceText} */
export function invoiceText(words, now = today()) {
  const lines = linesOf(words), from = dayOf(lines, now);
  return { day: from, due: dueOf(lines, from), numbers: numbersOf(lines), totals: totalsOf(lines), ibans: unique(lines.flatMap(({ cells }) => ibansIn(cells.map((c) => c.text).join(" ")))) };
}

// "0412", "RE-2026-0412" and "R 20260412" may be the same one; 2026-12 and 2026-123 are not, nor are A-100 and B-100.
/** @param {string} number @returns {string[]} */
const digits = (number) => number.match(/\d+/g) || [];
const letters = (/** @type {string} */ number) => number.toLowerCase().replace(/\P{L}/gu, "");
/** @param {string} a @param {string} b */
function alike(a, b) {
  const [short, long] = [digits(a), digits(b)].sort((x, y) => x.length - y.length), [x, y] = [letters(a), letters(b)];
  return (short.every((part) => long.includes(part)) || short.join("") === long.join("")) && (x.includes(y) || y.includes(x));
}
/**
 * The codes and the text of one invoice together. Where the text names several, a code says which one it is.
 * @param {PayCode[]} codes @param {InvoiceText | null} text null for a photo
 * @param {string[]} [own] the accounts of whom the invoice is for: one that is collected from there names no account to pay to
 * @param {boolean} [all] whether every page was looked at for codes: on one left out may be another for another amount
 * @returns {Invoice | null} null where neither says anything
 */
export function invoiceOf(codes, text, own = [], all = true) {
  const { day: from = "", due = "", numbers = [], totals = [], ibans = [] } = text || {}, others = ibans.filter((iban) => !own.includes(iban));
  // Codes for two accounts are two invoices. For one, some print a code for the whole amount and another with the discount.
  const account = only(codes.map((c) => c.iban)), code = account && !own.includes(account) ? codes[0] : null, read = code ? codes : [];
  const asked = unique(read.map((c) => c.cents).filter(Boolean)), paid = asked.length ? totals.filter((cents) => asked.includes(cents)) : totals;
  const meant = numbers.filter((number) => read.some((c) => c.number && alike(c.number, number)));
  const differs = [
    ...(code && others.length && !others.includes(code.iban) ? ["iban"] : []),
    ...(totals.length && !paid.length ? ["cents"] : []),
    ...(numbers.length && read.some((c) => c.named && !numbers.some((number) => alike(c.number, number))) ? ["number"] : []),
  ];
  /** @type {Invoice} */
  const invoice = {
    payee: code?.payee || "",
    iban: differs.includes("iban") ? "" : code?.iban || only(others) || "",
    // Beside a page left out, a code decides nothing by itself.
    cents: (all || totals.length === 1) && only(totals.length ? paid : asked) || 0,
    number: (!differs.includes("number") && only(numbers.length > 1 ? meant : numbers.length ? numbers : read.map((c) => c.number))) || "",
    day: from, due, code: !!code, text: !!(from || due || numbers.length || totals.length || others.length), differs,
  };
  return invoice.code || invoice.text ? invoice : null;
}
