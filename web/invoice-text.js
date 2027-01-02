// @ts-check
// What an incoming invoice says of itself, by the code a banking app scans ("Zahlen mit Code", EPC069-12) and by the text
// of its PDF: whom to pay and how much, its number and day, and the day it is due. It fills in a form that a person
// compares, so only what is said for sure is taken; where two places of the invoice disagree, neither is.
import { today } from "./domain.js";
import { ibansIn, plainIBAN, possibleIBAN } from "./iban.js";

/** named: whether the number is said to be the invoice's. @typedef {{ payee: string, iban: string, cents: number, number: string, named: boolean }} PayCode */
/** A piece of text and its place, counted from the upper left corner of its page. @typedef {{ page: number, x: number, y: number, width: number, size: number, text: string }} Word */
/** under: an amount that stands right below its caption. @typedef {{ x: number, width: number, text: string, under?: boolean }} Cell */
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

/** What a "|" parts are cells as well, each with its share of the width. @param {Cell} cell @returns {Cell[]} */
const apart = ({ x, width, text }) =>
  [...text.matchAll(/[^|]+/g)].map((m) => ({ x: x + (width * m.index) / text.length, width: (width * m[0].length) / text.length, text: m[0].replace(/\s+/g, " ").trim() })).filter((cell) => cell.text);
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
    cells.splice(0, cells.length, ...cells.flatMap(apart));
  }
  return lines.filter(({ cells }) => cells.length);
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

// The euro as invoices write it, and the other currencies one may name here. Not every three letters beside an amount are one: "USt" is none.
const coin = String.raw`(?:€|(?<!\p{L})(?:euros?|eur)(?!\p{L}))`, euro = new RegExp(coin, "iu");
const currencies = "chf|usd|gbp|czk|kč|huf|ft|pln|zł|sek|dkk|nok|isk|kr|ron|bgn|rsd|bam|try|uah|cad|aud|jpy|cny";
const foreign = new RegExp(String.raw`(?<!\p{L})(?:${currencies})(?!\p{L})|[$£¥]`, "iu");
// Amounts as they are written here. One with a blank before its last thousand cannot be told from two numbers, one below
// zero is nothing to pay, and one in another currency is not what the books need: all of them are left out. That currency may stand in the
// next cell, unless the amount has the euro before it.
const written = String.raw`(\d{1,3}(?:[.'’]\d{3})+|\d+),(\d\d)(?!\d|\s?%)`, spaced = String.raw`(\d{1,3}(?:\s\d{3})+),(\d\d)(?!\d|\s?%)`;
const inEuro = (/** @type {string} */ number) => new RegExp(String.raw`(?<!\d[.,'’]?\s?|[-−–]\s?${coin}?\s?|(?:${foreign.source})[\s:|)\]]*)${number}(?!\s?[-−–]|\s?(?:${foreign.source})|(?<!${coin}[\s:|)\]]*${number})[\s:|]*(?:${foreign.source}))`, "giu");
const amount = inEuro(written), blanks = inEuro(spaced);
const centsOf = (/** @type {RegExpExecArray} */ m) => Number(m[1].replace(/\D/g, "") + m[2]);
/** @param {string} text */
const amounts = (text) => [...text.matchAll(amount)].map(centsOf);
/** Those, and the ones a line may name as well: "1 250,00" is never taken, but may be more than a total that could be. @param {string} text */
const readings = (text) => [...amounts(text), ...[...text.matchAll(blanks)].map(centsOf)];
/** Whether an amount stands there, be it one that is nothing to pay. @param {string} text */
const hasAmount = (text) => /\d,\d\d(?!\d|\s?%)/.test(text);

// What a total is called. The names without "betrag" or "summe" are those of an article's price as well: they count in a line that has no word but theirs.
const captions = /(?<pay>zu (?:be)?zahlen|zu überweisen|(?:zahl|zahlungs|überweisungs)-?betrag|offener (?:rechnungs)?betrag)|(?<firm>(?:rechnungs|gesamt|end|brutto)-?(?:betrag|summe))|(?<!\p{L})(?:gesamt|total|summe|brutto)/giu;
const neutral = /(?<!\p{L})(?:netto\p{L}*|brutto\p{L}*|\p{L}*(?:betrag|summe|steuer|datum|nummer)|(?:ins)?gesamt(?:preis|kosten)?|endpreis|total|ust|mwst|in[kc]l\p{L}*|ex[kc]l\p{L}*|zzgl|zuzüglich|davon|darin|enthalten\p{L}*|anteil|euros?|eur|\p{L}*satz|(?:(?:be)?zahlen|überweisen)(?:de[rn]?)?|offener|fällig\p{L}*|zahlbar|rechnung\p{L}*|kass[ae]|abzug|ohne|von|vom|auf|aus|de[rsmn]|die|das|bis|zu[mr]|ihre?r?|und|sind|enthält|beinhaltet|gesetzl\p{L}*|gem(?:äß)?|ustg)(?!\p{L})/giu;
// "USt-IdNr." and "Steuer-Nr." name a company, no tax.
const tax = String.raw`(?:ust|mwst|\p{L}*steuer)(?!\p{L}|[\s.-]*(?:id|nr|nummer))`, ofTax = new RegExp(String.raw`(?<!\p{L})${tax}`, "iu");
const aPart = /warenwert|skonto|zwischen|übertrag|rabatt|nachlass|abzüglich|abzgl|anzahlung|bezahlt|erhalten|letzte|vorige|bisher/iu, without = /netto|ex[kc]l|ohne|zzgl|zuzüglich/iu;
// Terms of payment that mean the whole amount, for all their "ohne" and "netto".
const wholeAmount = /(?:ohne|kein) (?:jeden |weiteren )?(?:skonto-?)?abzug(?: von skonto)?|ohne skonto|netto kass[ae]|rein netto/giu;
/** Whether a line has no word of its own beside an amount and its name. @param {string} text */
const plain = (text) => !/\p{L}{3}/u.test(text.replace(wholeAmount, " ").replace(foreign, " ").replace(neutral, " "));
const namesPart = (/** @type {string} */ said) => aPart.test(said.replace(wholeAmount, ""));
const saysPart = (/** @type {string} */ said) => namesPart(said) || without.test(said.replace(wholeAmount, ""));
/** Whether a line is about the tax itself, as "zzgl. 20 % USt" is. "Versand inkl. USt" is not: that is the price of something. @param {string} text */
const taxLine = (text) => ofTax.test(text) && plain(text);
/** Whether that is said of a part of the total: of the net amount, or of the tax alone. @param {string} said */
const isPart = (said) => saysPart(said) || (ofTax.test(said) && !/in[kc]l|einschl|frei|befreit|(?<!\p{L})(?:samt|mit)\s/iu.test(said));
/** Whether a line has nothing but parts of this total, or the total again. @param {string} said @param {number} cents */
function partsOf(said, cents) {
  const row = readings(said), all = row.reduce((a, b) => a + b, 0);
  return row.every((one) => one === cents) || (row.length > 1 && all === cents) || ((namesPart(said) || (plain(said) && (saysPart(said) || ofTax.test(said)))) && row.every((part) => part < cents));
}
// The word right behind an amount that makes it a part.
const partBehind = new RegExp(String.raw`^(?:[\s(|,]|${coin}|\d{1,2}(?:,\d+)?\s?%)*(?:netto(?!\skass)|ex[kc]l|zzgl|zuzüglich|ohne (?:ust|mwst|\p{L}*steuer)|${tax}(?!.*(?:frei|befreit|enth|in[kc]l)))`, "iu");
const rates = [5, 7, 10, 13, 19, 20, 21, 22, 23, 27];
/** The rates, here or in the countries around, at which it is the tax in an amount. Not 25 %: in 100,00 that is the 20,00 which 20 % add to it. @param {number} whole @param {number} cents */
const ratesIn = (whole, cents) => rates.filter((percent) => Math.abs(cents - (whole * percent) / (100 + percent)) <= 2);
const taxIn = (/** @type {number} */ whole, /** @type {number} */ cents) => ratesIn(whole, cents).length > 0;
// What a line says to be in the amount above it, be it the tax or a part with a word of its own.
const inside = String.raw`(?:dar(?:in|unter)|davon|hierin|enth[aä]lt|beinhaltet|in[kc]l|einschl)`, hasTax = new RegExp(String.raw`(?<!\p{L})${inside}`, "iu"), hasPart = new RegExp("^" + inside, "iu");
/** The largest of a row, if all the others make it up, be each counted as often as it is there or once. @param {number[]} row */
function sumIn(row) {
  const most = Math.max(...row), others = row.filter((cents) => cents !== most);
  return [others, unique(others)].some((parts) => parts.length > 1 && parts.reduce((a, b) => a + b, 0) === most) ? most : 0;
}
/**
 * What a caption stands for in its line: the amount behind it, or the one there that the others make up. All of them and a 0 where nothing tells
 * them apart, none where it names a part.
 * @param {string} caption @param {string} said what follows it @returns {number[]}
 */
function amountsBehind(caption, said) {
  const found = [...said.matchAll(amount)], row = found.map(centsOf), [first, second] = found, name = first ? caption + said.slice(0, first.index) : "";
  if (!first || isPart(name)) return [];
  const upTo = said.slice(first.index + first[0].length, second?.index), sum = row.length > 2 ? sumIn(row) : 0;
  if (unique(row).length === 1) return partBehind.test(upTo) ? [] : [row[0]];
  // What is called gross is the sum itself, and a tax that is named has to fit.
  if (sum) return plain(said) && (sum === row[0] || !/brutto|in[kc]l/i.test(name)) && (!ofTax.test(said) || row.some((part) => taxIn(sum, part))) ? [sum] : [...row, 0];
  // "486,00 (inkl. 81,00 USt)" and "486,00 | 405,00 netto": a part that is named as one, and fits. A name in its own cell counts, as that of "zzgl. Versand".
  const [whole, part] = row, after = said.slice(second.index + second[0].length), own = (upTo.split("|").at(-1) || "") + after, behind = /\p{L}{3}/u.test(own) ? own : upTo + after;
  const fits = row.length === 2 && plain(behind) && !takesOff(behind) && (ofTax.test(behind) ? !adds.test(behind) && taxIn(whole, part) : /netto|ex[kc]l/i.test(behind) && part < whole && whole <= part * 1.28);
  return fits && !partBehind.test(upTo.split("|")[0]) ? [whole] : [...row, 0];
}
/** A caption alone in its line and the amount alone right below it are one line. @param {Line[]} lines @returns {Line[]} */
function withAmounts(lines) {
  /** @type {Line[]} */
  const all = [];
  for (let i = 0; i < lines.length; i++) {
    const { cells } = lines[i], next = lines[i + 1], under = cells.length === 1 && !hasAmount(cells[0].text) ? below(lines, i, cells[0]) : undefined;
    const one = under?.text && under.line === i + 1 && next.cells.length === 1 && hasAmount(under.text) && !/\p{L}/u.test(under.text.replace(euro, ""));
    all.push(one ? { ...lines[i++], y: next.y, cells: [cells[0], { ...next.cells[0], under: true }] } : lines[i]);
  }
  return all;
}
/**
 * What a caption without an amount beside it stands for: the one below it, past those named as parts. With a 0 where another one follows, which
 * may be the total as well. None on top of a table, or where the line has a word of its own, as that of an article does.
 * @param {Line[]} lines @param {string[]} texts @param {number} at @param {Cell} over @returns {{ cents: number[], at: number }}
 */
function amountUnder(lines, texts, at, over) {
  const past = (/** @type {number} */ line, cents = 0) => {
    let next = below(lines, line, over), whole = cents;
    // Whatever is said of the net amount or the tax is not it. Below an amount that could be, only the parts of that are passed.
    while (next.text && hasAmount(texts[next.line]) && ((!cents && isPart(`${next.left} ${next.text}`)) || (whole && partsOf(texts[next.line], whole)))) {
      whole = Math.max(whole, ...amounts(texts[next.line]));
      next = below(lines, next.line, over);
    }
    return next;
  };
  const own = lines[at].cells.find((cell) => cell.under), next = own ? { line: at, text: own.text } : past(at);
  const row = amounts(texts[next.line]), [cents, ...more] = amounts(next.text), goesOn = cents && hasAmount(past(next.line, cents).text);
  if (cents === undefined || !plain(texts[next.line]) || (goesOn && !own && lines[at].cells.length > 1)) return { cents: [], at };
  return { cents: goesOn || more.length || (row.length > 1 && sumIn(row) !== cents) ? [cents, 0] : [cents], at: next.line };
}
/**
 * What a caption stands for. rank: 2 where only a total is called so, 1 for "brutto". pay: whether it names what is to be paid. gross: whether it is called so.
 * inEuro: whether the euro is named with it
 * @typedef {{ cents: number[], at: number, rank: number, pay: boolean, gross: boolean, inEuro: boolean }} Named
 */
const moneyLast = new RegExp(String.raw`,\d\d(?:[\s|]|${coin})*$`, "iu");
/** @param {Line[]} lines @param {string[]} texts @returns {Named[]} */
const namedTotals = (lines, texts) => texts.flatMap((text, at) => {
  const all = [...text.matchAll(captions)], beside = hasAmount(text) && !lines[at].cells.some((cell) => cell.under);
  // In "Rechnungsbetrag 486,00 brutto" the word belongs to the amount before it.
  const marks = all.filter((m, n) => {
    const before = n ? text.slice(all[n - 1].index, m.index) : "";
    return !(/^brutto$/i.test(m[0]) && moneyLast.test(before) && !isPart(before));
  });
  return marks.flatMap((m, n) => {
    const { pay, firm } = m.groups || {}, rank = pay || firm ? 2 : /brutto/i.test(m[0]) ? 1 : 0;
    if ((rank < 2 || !beside) && !plain(text)) return [];
    const before = text.slice(0, m.index), own = before.split(/,\d\d|\|/).at(-1) + m[0], behind = text.slice(m.index + m[0].length, marks[n + 1]?.index);
    const said = { rank, pay: !!pay, gross: /brutto/i.test(own + behind.split(/\d,\d\d/)[0]) };
    if (beside) return [{ ...said, cents: amountsBehind(own, behind), at, inEuro: euro.test(text) }];
    if (isPart(own + behind.split("|")[0]) || foreign.test(text)) return [];
    const under = amountUnder(lines, texts, at, lines[at].cells[before.split(" | ").length - 1]);
    return [{ ...said, ...under, inEuro: euro.test(text + " " + texts[under.at]) }];
  }).filter(({ cents }) => cents.length);
});

const less = /rabatt|nachlass|abz(?:gl|üglich)|abschlag|akonto|gutschrift|guthaben|(?:an|teil|voraus|vor|raten)zahlung|(?:ihre|geleistete|erfolgte|bisherige) zahlung|zahlung(?:en)? (?:vom|am) |zahlungseingang|bezahlt|erhalten|eingelangt|rückgeld|(?<!\p{L})minus(?!\p{L})/iu;
const signed = String.raw`\s?${coin}?\s?(?:\d{1,3}(?:[.'’\s]\d{3})+|\d+),\d\d`, minus = new RegExp(String.raw`[-−–]${signed}|,\d\d\s?[-−–]`, "iu");
/** Whether a line takes something off a total. A discount for paying early does not: it is up to who pays. @param {string} text */
const takesOff = (text) => (less.test(text) || minus.test(text)) && !/skonto/i.test(text);
const adds = /zzgl|zuzüglich|ex[kc]l|ohne (?:ust|mwst|\p{L}*steuer)/iu, plus = new RegExp(String.raw`(?:^|\|)\s*(?:\+|plus(?!\p{L}))|\+${signed}`, "iu");
/** The smallest amount of a line, also one below zero, which is the discount in "10 % von 500,00 | 50,00" and the tax beside its net amount. @param {string} text */
const least = (text) => Math.min(...readings(text.replace(/[-−–]/g, " ")));
/** Whether that is an amount in euros, and not nothing. @param {number} cents */
const counts = (cents) => cents > 0 && cents < Infinity;
/** Whether a line adds an amount to a total. @param {string} text */
const addsTo = (text) => (adds.test(text) || plus.test(text)) && amounts(text).length > 0;
/** What a list comes to up to each of its numbers. @param {number[]} list */
function running(list) {
  let sum = 0;
  return list.map((one) => (sum += one));
}
const taxAt = new RegExp(String.raw`(?<!\p{L})(?=${tax}(?![\s.-]*(?:basis|grundlage)))`, "iu");
/** Each line which says so, and each rate in "USt 10 % 5,00 | USt 20 % 10,00". @param {string[]} texts @param {(text: string) => boolean} says */
const piecesOf = (texts, says) => texts.filter((text) => hasAmount(text) && says(text)).flatMap((text) => {
  const each = (" " + text).split(taxAt).slice(1);
  return each.length > 1 && each.every(hasAmount) ? each : [text];
});
const total = (/** @type {number[]} */ list) => list.reduce((a, b) => a + b, 0);
/** The amounts of those, and all of them together. @param {string[]} texts @param {(text: string) => boolean} says */
function partsIn(texts, says) {
  const all = piecesOf(texts, says).map(least);
  return new Set([...all, total(all)].filter(counts));
}
/**
 * The total of an invoice: an amount that is named as one and explains the others that are, as the same amount, one before something was taken
 * off or one without the tax. So it does with the largest amount there, and nothing behind it takes off or adds anything more.
 * @param {Line[]} found @returns {number[]}
 */
function totalsOf(found) {
  const lines = withAmounts(found), texts = lines.map(({ cells }) => cells.map((c) => c.text).join(" | ")), every = unique(texts.flatMap(readings));
  if (texts.some((text) => foreign.test(text)) && !texts.some((text) => euro.test(text))) return [];
  const taken = partsIn(texts, takesOff), taxes = partsIn(texts, taxLine), nets = texts.filter((text) => /netto|ex[kc]l|zwischen/i.test(text)).flatMap(amounts);
  const called = new Set(texts.filter((text) => /netto|ex[kc]l/i.test(text) && plain(text) && amounts(text).length === 1).map(least));
  // No tax is as much as a third of its net amount. Whatever names a tax may make an amount the net one, but only a line about the tax explains another.
  const taxed = (/** @type {number} */ net, /** @type {number} */ cents, by = taxes) => by.has(cents - net) && cents < net * 1.3, anyTax = partsIn(texts, (text) => ofTax.test(text));
  const sums = every.filter((cents) => nets.some((net) => taxed(net, cents)));
  // "Summe" on top of a total may be that of the articles, unless it is made up of its own net amount and tax.
  const all = namedTotals(lines, texts), best = Math.max(...all.map(({ rank }) => rank)), first = all.findIndex(({ rank }) => rank === best);
  const named = all.filter(({ rank, cents }, i) => rank >= best - 1 || i > first || sums.includes(cents[0])), values = unique(named.flatMap(({ cents }) => cents));
  // The tax may be named without its amount, be it beside a total.
  const aboutTax = texts.filter(taxLine), untold = aboutTax.length > 0 && aboutTax.every((text) => amounts(text).every((one) => values.includes(one)));
  // What all lines up to each one come to, without the totals: with the tax among them, or without it, as the totals may have it in them already.
  // What is in an amount adds nothing to it.
  const stops = new Set(named.map(({ at }) => at)), steps = texts.map((text, i) => (hasAmount(text) && !stops.has(i) && (takesOff(text) || taxLine(text) || !hasPart.test(text)) ? text : ""));
  const upTo = [true, false].map((tax) => running(steps.map((text) => (!text || (!tax && taxLine(text)) ? 0 : takesOff(text) ? -least(text) : least(text)))));
  // Of several amounts in a line nobody knows which one counts, unless it takes something off or is about the tax. Nor whether a mere net amount
  // or a part is that of the total above.
  const isNet = (/** @type {string} */ text) => namesPart(text) || (/netto|ex[kc]l|ohne/i.test(text) && plain(text));
  const open = running(steps.map((text) => Number(!!text && !takesOff(text) && (isNet(text) || (!taxLine(text) && unique(readings(text)).length > 1)))));
  // A total that has its tax in it is no net one, and none comes to it: by its name, with its own net amounts and tax, or with one that is the
  // tax in it and not on top of it. Where a line below it says so, the tax may only be that of the next total if it fits there.
  const fits = (/** @type {number} */ one) => rates.some((percent) => [-2, -1, 0, 1, 2].map((by) => Math.round((one * percent) / (100 + percent)) + by).some((part) => taxes.has(part) && taxIn(one, part) && !taxIn(one + part, part)));
  // What they are the tax in, by the rates they name, and what they come on top of: two amounts of one rate both count, one that is there twice does
  // not. The largest of a rate that is the sum of its others, with or without what is there twice, may stand for them: what explains more totals counts.
  // Two that differ by just this tax are the one before it and the one with it, whatever else is in them without a tax, unless something is taken
  // off between them.
  /** @type {Map<number, number[]>} */
  const byRate = new Map();
  for (const text of piecesOf(texts, taxLine)) {
    const percent = Number(/(\d{1,2}(?:,\d+)?)\s?%/.exec(text)?.[1].replace(",", "."));
    if (percent > 0) byRate.set(percent, [...(byRate.get(percent) || []), least(text)]);
  }
  const shares = [...byRate].map(([percent, all]) => {
    const most = Math.max(...all), others = all.filter((one) => one !== most), each = unique(all);
    return { percent, each, most: [others, unique(others)].some((some) => total(some) === most) ? [most] : each };
  });
  // That is tried for each rate by itself. Any beyond as many as there are, here and around, are read the same way.
  const ways = Array.from({ length: 2 ** Math.min(shares.length, rates.length) }, (_, way) =>
    shares.flatMap(({ percent, each, most }, i) => ((way >> Math.min(i, rates.length - 1)) & 1 ? each : most).map((cents) => ({ percent, cents }))));
  // How many lines up to each one take something off. A total after a discount is none of them, nor is a payment of nothing.
  const off = running(steps.map((text) => Number(takesOff(text) && counts(least(text)))));
  const differ = (/** @type {number} */ one, /** @type {number} */ more) => named.some((a) => a.cents.includes(one) && named.some((b) => b.cents.includes(more) && off[a.at] === off[b.at]));
  const [rated] = ways.map((some) => {
    const base = total(some.map(({ percent, cents }) => (cents * 100) / percent)), near = (/** @type {number} */ sum) => (/** @type {number} */ one) => Math.abs(sum - one) <= 12 * some.length;
    const tax = total(some.map(({ cents }) => cents)), net = near(base), withThem = near(base + tax), before = (/** @type {number} */ one) => tax > 0 && differ(one, one + tax);
    return { many: some.length > 1, net, before, withThem, explained: values.filter((one) => net(one) || before(one) || withThem(one) || (tax > 0 && differ(one - tax, one))).length };
  }).sort((a, b) => b.explained - a.explained);
  const allNets = [total(nets), total(unique(nets))], within = texts.map((text) => (taxLine(text) && hasTax.test(text) ? least(text) : null));
  const gross = new Set(named.filter(({ cents: [one], at, gross: called }) => {
    if (called || sums.includes(one) || allNets.some((net) => taxed(net, one)) || rated.withThem(one)) return true;
    const next = texts.findIndex((_, i) => i > at && stops.has(i)), said = within.slice(at, next < 0 ? undefined : next).some((tax) => tax !== null && !taxIn(one + tax, tax));
    // Several rates whose net amounts make it up come on top of it, even if one of them alone would fit in it. So they do where the next total is
    // larger by just them, unless it is said that they are in this one.
    return !(rated.many && (rated.net(one) || (rated.before(one) && !said))) && (said || fits(one));
  }));
  const allTax = Math.max(0, ...taxes), inOthers = texts.some((text) => foreign.test(text));
  /** What the lines take off a total, less what they add. @param {string[]} some */
  const change = (some) => some.reduce((sum, text) => sum + (takesOff(text) ? least(text) : -least(text)), 0);
  const sure = (named.some(({ cents }) => cents.length > 1) ? [] : values).filter((cents) => {
    const adding = sums.includes(cents), own = named.filter((one) => one.cents[0] === cents), last = Math.max(...own.map(({ at }) => at)), pay = own.some((one) => one.pay), weak = own.every(({ rank }) => rank < 2);
    // The amounts before something was taken off it, or off its net amount. One that follows it needs what is taken off behind it as well.
    const from = [cents, ...nets.filter((net) => taxed(net, cents))], since = (/** @type {Set<number>} */ off) => every.filter((more) => from.some((one) => off.has(more - one)));
    // Another total above it is such an amount too, if all that stands between the two leads from one to the other.
    const start = Math.min(...own.map(({ at }) => at)), above = named.filter((one) => !one.pay && one.at < start && open[start] === open[one.at] && upTo.some((sum, without) => (without || !gross.has(one)) && one.cents[0] + sum[start] - sum[one.at] === cents));
    const earlier = [...since(taken), ...above.map((one) => one.cents[0])], later = since(partsIn(texts.slice(last + 1), takesOff)), before = Math.max(cents, ...earlier), behind = (/** @type {number} */ i) => (i > last ? later : earlier);
    // Beside an amount in another currency, only one that is said to be in euros is.
    if (inOthers && !own.some(({ inEuro }) => inEuro)) return false;
    // With a tax that is named it comes to another amount: it is the net one. What is called net itself is not such an amount.
    if (every.some((more) => taxed(cents, more, anyTax) && !(pay && earlier.includes(more)) && !called.has(more))) return false;
    // All up to the one before may be parts of that, as the articles are. What has no word of its own is none, nor is what follows, unless it is known.
    const beyond = texts.filter((text, i) => !takesOff(text) && readings(text).some((more, _, row) => more > before ||
      (more > cents && !pay && !isPart(text) && (i > last || (row.length === 1 && plain(text))) && !behind(i).some((whole) => whole === more || taxed(more, whole)))));
    // A larger amount has a word of its own, as a list price has, beside a total that adds up or is what is to be paid.
    const larger = beyond.length && (weak || !(pay || adding) || beyond.some((text) => plain(text) || readings(text).some((more) => taxIn(more, more - cents))));
    // What lines take off or add, all of it together. The tax in this total is not added.
    const inIt = (/** @type {string} */ text) => taxLine(text) && amounts(text).some((one) => from.some((net) => [one, allTax].includes(cents - net)) || taxIn(cents, one) || taxIn(cents, cents - one));
    const changing = (/** @type {number} */ after, /** @type {number} */ until = texts.length) => texts.slice(after + 1, until).filter((text) => (takesOff(text) && hasAmount(text) ? ![0, cents].includes(least(text)) : addsTo(text) && !inIt(text)));
    // What stands between another total and this one leads to it, be it summed up in a line of its own.
    const leads = (/** @type {number} */ other, /** @type {number} */ at) => {
      const some = changing(at, own.find((one) => one.at > at)?.at), all = [change(some), sumIn(some.filter(takesOff).map(least))].filter(Boolean);
      return !some.length || from.some((one) => all.includes(other - one));
    };
    // Another total is that of the same invoice before something was taken off, or before the tax came to it.
    const others = named.every((one) => {
      const { cents: [other], at } = one;
      return other === cents || above.some((more) => more.at === at) || (behind(at).includes(other) && (at > last || leads(other, at))) || (!one.pay && at <= last && !gross.has(one) && (taxed(other, cents) || (untold && taxIn(cents, cents - other))));
    });
    // What is taken off or added below it has led to it, or to its net amount: the amount before that is there, the one after it is not, and
    // nothing above took off the same.
    const under = changing(last), all = change(under), offAbove = texts.slice(0, last).filter((text) => takesOff(text) && hasAmount(text)).map(least);
    const led = !under.length || (from.some((one) => every.includes(one + all)) && !from.some((one) => every.includes(one - all)) && !under.some((text) => takesOff(text) && offAbove.includes(least(text))));
    return !larger && others && led && sums.every((sum) => sum <= before) && lines.every(({ page }, i) => {
      const text = texts[i], row = amounts(text), part = least(text), ofIt = ofTax.test(text);
      // A tax that comes to this amount makes it the net one, unless it is the tax in another one, before something was taken off. So do
      // prices without the tax where none is named.
      const holds = (/** @type {number} */ rate) => earlier.some((whole) => (pay || whole !== cents + part) && ratesIn(whole, part).includes(rate));
      if (ofIt && row.length < 3 && !adding && !taxIn(cents, part) && ratesIn(cents + part, part).some((rate) => !holds(rate))) return false;
      if (ofIt && !row.length && adds.test(text) && page === lines[last].page) return adding || nets.some((net) => taxIn(cents, cents - net)) || (i <= last && !!taxes.size);
      return i <= last || (takesOff(text) && hasAmount(text)) || addsTo(text) || !weak || partsOf(text, cents);
    });
  });
  // Otherwise it may be each of them, or none. A mere sum says nothing.
  return sure.length === 1 ? sure : best > 0 ? unique([...values, ...sums, 0]) : [];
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
