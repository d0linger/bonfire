// @ts-check
// Which booking a line of a bank statement stands for. Amount and direction must be the same; then a number, the name or
// the account says so, or that nothing else comes into question. Where that is not sure, the page asks: a line taken for
// a booking it does not stand for would hide that one is missing. Loaded with the comparison (bank-compare.js).
import { outgoing, partnerNames } from "./shared.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {{ date: string, cents: number, party: string, text: string, reference: string, iban: string }} Line cents: less than nothing where money went out
 * @typedef {{ id: string, date: string, cents: number, names: string[], words: string[], numbers: RegExp[], iban: string, row: Row }} Entry
 *   a booking as it is compared. names: the words of whom it is with; words: all it says
 * @typedef {{ since: string, until: string }} Span
 */

// The bookings that move money and can stand on a bank statement: not claims, openings, counted balances, prices or
// expenses paid privately.
const bankKinds = new Set("income expense refund deposit deposit-return transfer reimbursement card fee payout cashback presale supply skim return payment donation".split(" "));
// Those that move money from their account to another one (To), as the account balances count them.
const twoSided = new Set(["transfer", "return", "supply", "skim", "payout", "cashback"]);
/**
 * Whether a booking brings money onto the account. On a selected account, a booking between two accounts counts by the
 * side the account is on; without one a transfer brings none. Others count by their kind.
 * @param {Row} b @param {string} [account]
 */
export const bankInflow = (b, account) =>
  b.Kind === "transfer" || (!!account && twoSided.has(b.Kind)) ? !!account && b.Data.To === account : !outgoing(b);
/** Whether a booking can stand on the statement of the account, or of the bank where no accounts are kept. cash: one paid in cash too, which may be wrong. @param {Row} b @param {string} [account] */
export const onBank = (b, account, cash = false) =>
  bankKinds.has(b.Kind) && !b.Data.Retired && !!b.Data.Date && !!b.Data.Amount &&
  (account ? b.Data.Account === account || (twoSided.has(b.Kind) && b.Data.To === account) : b.Kind !== "transfer" && (cash || b.Data.Method !== "Bar"));

const day = (/** @type {string} */ date) => Date.parse(date + "T00:00:00Z") / 864e5;

// "Müller", "MUELLER" and "Muller" are one name.
const folded = (/** @type {unknown} */ text) => String(text || "").toLowerCase().replaceAll("ß", "ss").normalize("NFD").replace(/\p{M}/gu, "").replace(/([aou])e/g, "$1");
// What nearly every transfer or booking says, legal forms, titles and months tell nobody apart.
const everyday = new Set((
  "spende spenden rechnung rechnungen rechnungsnummer rechnungsnr kundennummer kundennr kunde nummer beleg belegnummer zahlung bezahlung überweisung gutschrift lastschrift dauerauftrag " +
  "auftrag auftraggeber empfänger einzug betrag summe datum konto verwendungszweck zahlungsreferenz referenz mandat iban bic sepa eur euro karte kartenzahlung bankomat pos dankt danke herzlichen dank " +
  "feuerwehr freiwillige ffw verein für vom von und der die das den dem des mit aus bei zum zur auf per pro inkl exkl ihr ihre ihren unser unsere siehe laut " +
  "gmbh gesmbh gesellschaft ges mbh keg ohg egen gen reg familie fam firma herr frau herrn ing mag dipl prof jänner januar februar feber märz april mai juni juli august september oktober november dezember " +
  "donation invoice payment receipt transfer reference number amount thank thanks the and for from with"
).split(" ").map((word) => folded(word)));
const isYear = (/** @type {string} */ digits) => /^(?:199\d|20\d\d)$/.test(digits);
/** What tells a text apart from others: its words and longer numbers. @param {unknown} text @param {Set<string>} [own] the brigade's own name */
export const tellingWords = (text, own) =>
  [...new Set(folded(text).match(/\p{L}{3,}|\d{4,}/gu) || [])].filter((word) => !everyday.has(word) && !own?.has(word) && !isYear(word));
// "Versicherung" is in "Unfallversicherung".
const sameWord = (/** @type {string} */ a, /** @type {string} */ b) =>
  a === b || (Math.min(a.length, b.length) >= 6 && !/\d/.test(a + b) && (a.includes(b) || b.includes(a)));
const allIn = (/** @type {string[]} */ some, /** @type {string[]} */ all) => some.length > 0 && some.every((word) => all.some((other) => sameWord(word, other)));

/**
 * The invoice and other numbers a text names, each as a pattern that finds it however its groups are set apart:
 * "RE-2026/117" in "re 2026-117". Short ones count only with the letters before them. A date, a year and a period such
 * as "2026/27" are none.
 * @param {unknown} text @returns {RegExp[]}
 */
export function numbersIn(text) {
  const found = [];
  for (const { 0: whole, 1: letters = "" } of String(text || "").matchAll(/(?<![\p{L}\d])(?:(\p{L}+)[\s.:/_-]{0,3})?\d+(?:[./_-]\d+)*(?![\d])/gu)) {
    const number = whole.slice(letters.length).replace(/^\D+/, ""), groups = number.split(/\D/), telling = groups.filter((group) => !isYear(group)).join("").length;
    if (/^(?:\d{1,2}[./-]\d{1,2}[./-](?:\d\d|\d{4})|\d{4}-\d\d-\d\d)$/.test(number) || /^(?:eur|euro|uhr|um|am|vom|bis|seit)$/i.test(letters)) continue;
    const alone = telling >= 5 || (telling >= 3 && telling < groups.join("").length);
    if (!alone && (telling < 3 || !letters)) continue;
    found.push(new RegExp((alone ? "(?<!\\d)" : "(?<!\\p{L})" + letters + "[\\s.:/_-]{0,3}") + groups.join("[./_-]?") + "(?!\\d)", "iu"));
  }
  return found;
}

const plainIBAN = (/** @type {unknown} */ value) => String(value || "").replace(/\s+/g, "").toUpperCase();
/** The brigade's own name, which many transfers to it and many bookings say. @param {Row[]} rows */
export const ownWords = (rows) => new Set(tellingWords(rows.find((r) => r.Kind === "organization")?.Data.Label));

/**
 * What a booking, an open invoice or a claim can be recognised by on a bank statement.
 * @param {Row[]} rows of its workspace @param {Set<string>} own
 */
export function recogniser(rows, own) {
  const byID = new Map(rows.map((r) => [r.ID, r])), partner = partnerNames(rows), issued = new Map();
  for (const r of rows)
    if (r.Kind === "original" && r.Data.Number && r.Data.Reference) {
      // An invoice to a sponsor names its number; the payer's transfer may say it.
      const claim = byID.get(r.Data.Reference)?.Kind === "payment" ? byID.get(r.Data.Reference)?.Data.Reference : r.Data.Reference;
      issued.set(claim, [...(issued.get(claim) || []), "Rechnung " + r.Data.Number]);
    }
  return (/** @type {Row} */ row, /** @type {number} */ cents) => {
    const { Data } = row, settles = [byID.get(Data.Reference || ""), byID.get(Data.Fields?.bill || "")].filter((r) => r != null);
    const contact = [row, ...settles].map((r) => byID.get(r.Data.Contact || "")).find(Boolean);
    const said = [row, ...settles].flatMap((r) => [
      r.Data.Label, byID.has(r.Data.Reference || "") || /^(?:source:|[0-9a-f]{8}-)/.test(r.Data.Reference || "") ? "" : r.Data.Reference, r.Data.Fields?.receipt, r.Data.Fields?.paymentRef, ...(issued.get(r.ID) || []),
    ]).filter(Boolean);
    const names = tellingWords(partner(row), own);
    return {
      id: row.ID, date: Data.Date || "", cents, row, names,
      words: [...new Set([...names, ...said.flatMap((text) => tellingWords(text, own))])],
      numbers: said.flatMap(numbersIn),
      iban: plainIBAN([row, ...settles, contact].map((r) => r?.Data.Fields?.iban).find(Boolean)),
    };
  };
}
/** A workspace's bookings as they are compared with a statement. @param {Row[]} rows @param {Set<string>} own @param {string} [account] @returns {Entry[]} */
export function comparable(rows, own, account, cash = false) {
  const recognised = recogniser(rows, own);
  return rows.filter((r) => onBank(r, account, cash)).map((r) => recognised(r, (bankInflow(r, account) ? 1 : -1) * Number(r.Data.Amount)));
}

const numbered = 3, named = 2, hinted = 1;
/** What speaks for a booking: a number it names, its partner's name or account, a word they share, or nothing. @param {Entry} entry @param {ReturnType<typeof spoken>} line */
function evidence(entry, line) {
  if (entry.numbers.some((number) => number.test(line.said))) return numbered;
  if (entry.iban && entry.iban === line.iban) return named;
  // All of the name, as a family's members and a place's firms share a part of it: the booking's in the line, or the line's in the booking.
  const whole = line.party.length ? entry.names : entry.words;
  if (allIn(line.party, entry.words) || ((entry.names.length || whole.length > 1) && allIn(whole, line.words))) return named;
  return entry.words.some((word) => line.words.some((other) => sameWord(word, other))) ? hinted : 0;
}
/** How many of a booking's words the line says too. @param {Entry | undefined} entry @param {ReturnType<typeof spoken>} line */
const sharedWords = (entry, line) => (entry?.words || []).filter((word) => line.words.some((other) => sameWord(word, other))).length;
/** @param {Line} line @param {Set<string>} own */
function spoken(line, own) {
  const said = [line.party, line.text, line.reference].join(" ");
  return { said, words: tellingWords(said, own), party: tellingWords(line.party, own).filter((word) => !/\d/.test(word)), iban: plainIBAN(line.iban) };
}

/**
 * The lines of a file that were settled from one of another kind, or read with other columns, which words them otherwise. The bank's
 * own day and amount tell them, and of several alike what their bookings say.
 * @template {Line} L @template {{ date: string, cents: number, entry?: Entry }} K entry: its booking, where it is at hand
 * @param {L[]} lines @param {K[]} settled @param {{ own: Set<string>, refused: (line: L, each: K) => boolean }} known @returns {Map<L, K>}
 */
export function sameLines(lines, settled, { own, refused }) {
  /** @type {Map<string, { line: L, words: ReturnType<typeof spoken> }[]>} */
  const alike = new Map(), key = (/** @type {L | K} */ { date, cents }) => date + " " + cents;
  for (const each of settled) alike.set(key(each), []);
  for (const line of lines) alike.get(key(line))?.push({ line, words: spoken(line, own) });
  const pairs = settled.flatMap((each) => (alike.get(key(each)) || []).filter(({ line }) => !refused(line, each))
    .map(({ line, words }) => ({ line, each, told: each.entry ? 1000 * evidence(each.entry, words) + sharedWords(each.entry, words) : 0 })));
  const found = new Map(), taken = new Set();
  for (const { line, each } of pairs.sort((a, b) => b.told - a.told))
    if (!found.has(line) && !taken.has(each)) {
      found.set(line, each);
      taken.add(each);
    }
  return found;
}

// So many days may lie between a booking and its line, as it may bear the invoice's day: where a name or number, or an
// amount that is not common, speaks for it; else; to be sure of it; and to be sure of a common amount.
const farthest = 60, aMonth = 31, usual = 20, aWeek = 7;
// An amount such as 50 € is common: without a name or number it says nothing. 48.73 € twice within weeks is rare.
const isRare = (/** @type {number} */ cents) => cents % 500 !== 0;

/**
 * The booking each line stands for, the surest pairs first; each booking stands for one line. Lines without any are not in
 * the result. A pair is sure only where the booking has no line of its own elsewhere, as a statement before or after this one
 * that was not compared may hold it, and where no other booking or line that fits as well is left over.
 * @template {Line} L @template {Entry} E
 * @param {L[]} lines @param {E[]} entries those no other line stands for
 * @param {{ span: Span, compared?: Span[], own?: Set<string>, refused?: (line: L, entry: E) => boolean, doubted?: (line: L) => boolean, asks?: (entry: E) => boolean }} known
 *   compared: the days earlier statements cover. refused: a pair somebody said no to. doubted: a line that had one, for which only a name or number
 *   counts. asks: a booking that is never sure
 * @returns {Map<L, { entry: E, sure: boolean }>}
 */
export function matchLines(lines, entries, { span, compared = [], own = new Set(), refused = () => false, doubted = () => false, asks = () => false }) {
  /** @type {Map<number, E[]>} */
  const byAmount = new Map(entries.map((entry) => [entry.cents, []]));
  for (const entry of entries) byAmount.get(entry.cents)?.push(entry);
  const covered = ({ entry: { date } }) => [span, ...compared].some((each) => each.since <= date && date <= each.until);
  const pairs = lines.flatMap((line) => {
    const same = byAmount.get(line.cents) || [], words = same.length ? spoken(line, own) : null;
    return same.flatMap((entry) => {
      const apart = Math.abs(day(line.date) - day(entry.date));
      if (!words || apart > farthest || refused(line, entry)) return [];
      const level = evidence(entry, words);
      if (level < named && (doubted(line) || (apart > aMonth && !isRare(line.cents)))) return [];
      // Each names somebody else.
      return [{ line, entry, apart, level, shared: level < named ? 0 : sharedWords(entry, words), odds: level < named && entry.names.length > 0 && words.party.length > 0 }];
    });
  });
  /** @typedef {typeof pairs[number]} Pair @type {Map<L | E, Pair>} */
  const taken = new Map(), /** @type {Map<L, { entry: E, sure: boolean }>} */ found = new Map();
  const free = (/** @type {Pair} */ p) => !taken.has(p.line) && !taken.has(p.entry), better = (/** @type {Pair} */ a, /** @type {Pair} */ b) => b.level - a.level || a.apart - b.apart || b.shared - a.shared;
  const take = (/** @type {Pair[]} */ some, /** @type {(p: Pair) => boolean} */ sure) => {
    for (const p of [...some].sort((a, b) => better(a, b) || a.line.date.localeCompare(b.line.date)))
      if (free(p)) {
        found.set(p.line, { entry: p.entry, sure: !asks(p.entry) && sure(p) });
        taken.set(p.line, p).set(p.entry, p);
      }
  };
  const strong = pairs.filter((p) => p.level >= named);
  take(strong, (p) => (p.level === numbered && p.apart <= usual) || (covered(p) && (p.level === numbered || p.apart <= (isRare(p.line.cents) ? usual : aWeek))));
  for (const p of strong) {
    const ofLine = taken.get(p.line), ofEntry = taken.get(p.entry), instead = ofLine && ofEntry ? undefined : ofLine || ofEntry, pair = instead && found.get(instead.line);
    if (instead && pair && !better(instead, p)) pair.sure = false;
  }
  // What is left tells less: here it counts whether anything else comes into question.
  const rest = pairs.filter((p) => p.level < named && free(p)), near = rest.filter((p) => p.apart <= usual);
  const lone = (/** @type {Pair} */ p) => !near.some((q) => q !== p && q.level >= p.level && (q.line === p.line || q.entry === p.entry));
  take(rest, (p) => isRare(p.line.cents) && covered(p) && p.apart <= usual && (p.level === hinted || !p.odds) && lone(p));
  return found;
}

/**
 * The open invoice or claim a line may pay: the one it names, with a part of the amount too, else the only one of the same
 * amount or the one of them that shares a word. Of several it names alike, the one that is open longest. told: whether its words say so.
 * several: that many have the amount and none is told apart.
 * @template {Entry} E
 * @param {Line} line @param {E[]} open their open amount, less than nothing where the brigade owes it @param {Set<string>} own
 * @returns {{ entry?: E, told: boolean, several: number }}
 */
export function settledBy(line, open, own) {
  const words = spoken(line, own), sign = Math.sign(line.cents);
  const rated = open.filter((entry) => Math.sign(entry.cents) === sign).map((entry) => ({ entry, level: evidence(entry, words), same: entry.cents === line.cents }));
  const best = rated.filter(({ entry, level, same }) => same ? level >= named : level === numbered && Math.abs(line.cents) < Math.abs(entry.cents))
    .sort((a, b) => b.level - a.level || Number(b.same) - Number(a.same) || a.entry.date.localeCompare(b.entry.date));
  if (best.length) return { entry: best[0].entry, told: true, several: 1 };
  const same = rated.filter((r) => r.same), hints = same.filter((r) => r.level === hinted);
  if (hints.length === 1) return { entry: hints[0].entry, told: true, several: 1 };
  return same.length === 1 ? { entry: same[0].entry, told: false, several: 1 } : { told: false, several: same.length };
}

// Cash carried to the bank or fetched there changes places; most of what stands on it was booked already. "Bargeldlos" is none.
const broughtIn = /einzahlung|bargeld(?!los)|bareinlage|munzgeld/, takenOut = /behebung|bargeld(?!los)|auszahlung|geldautomat|geldausgabe|bankomat(?!\s*-?\s*(?:kart|kass|zahl))/;
/** What a line says of itself: cash that changed places, a donation, or nothing. @param {Line} line @returns {"cash" | "donation" | ""} */
export function natureOf({ cents, party, text, reference }) {
  const said = folded([party, text, reference].join(" "));
  if ((cents > 0 ? broughtIn : takenOut).test(said)) return "cash";
  return cents > 0 && /(?<!\p{L})spende|donation/u.test(said) ? "donation" : "";
}
