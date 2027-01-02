// The groups of the report for the general assembly, and which of them a booking belongs to: the one somebody chose, its
// category, what its kind says, or the words it was entered with. The words are German, as the books are kept here. Loaded
// with that report. The choices are kept beside the bookings (server/report_groups.go), so a closed year stays as it is.
import { flowOf, translatedIn } from "./shared.js";

/** @typedef {import("./domain.js").Row} Row */
/** @typedef {{ id: string, name: string, short?: string, words?: string, within?: string, weak?: string, weakWithin?: string }} Group */

// Words at the start of a word, and those that count anywhere within one. A weak one counts only where no group has a better
// one: "Versicherung Feuerwehrhaus" is about the insurance. The order decides between two that fit.
const fete = "maibaum|maifest|frühschoppen|heurig|schnaps|preisschnaps|punsch|glühwein|advent|nikol|krampus|christbaum|tombola|losverkauf|musik|band(?!\\p{L})|dj(?!\\p{L})|akm(?!\\p{L})|zelt|kellner|schank|ausschank|grill|plakat|flyer|eintritt|festschrift|festzelt|festbier|festakt|festwirt|festhalle|deko|hüpfburg|feuerwerk|sonnwend|osterfeuer|kirtag|kirchtag|kirchweih|flohmarkt|wandertag|wechselgeld|ball(?!\\p{L})|ballkart|ballspend";
const back = "rück(?:zahl|erstatt|vergüt|überw|gab|buch)";
const feteWithin = "fest(?:e|es|s)?(?!\\p{L})|veranstaltung|(?:feuerwehr|masken|gschnas|faschings)ball|schnapsen";
/** @type {Group[]} */
const spentFor = [
  { id: "vehicles", name: "Vehicles and fuel", short: "Vehicles",
    words: "treibstoff|diesel|benzin|adblue|tanke|tankrechn|tankfüll|reifen|pickerl|§ ?57|kfz|ölwechsel|motoröl|vignette|maut(?!\\p{L})|autowäsche|autoreparatur|fahrzeug(?:service|reparatur|wäsche|kauf|ankauf)",
    within: "(?<![gt])reifen(?!\\p{L})|betank", weak: "fahrzeug|auto(?!ma|r|no)|anhänger|lkw|pkw|werkstatt|[trkh]?lf[ab]?(?!\\p{L})|mtf|kdo|vf(?!\\p{L})|wlf", weakWithin: "batterien?(?!\\p{L})" },
  { id: "youth", name: "Youth brigade", words: "jugend|fj(?!\\p{L})|jungfeuerwehr|zeltlager|kinderfeuerwehr|wissenstest", within: "jugend" },
  { id: "clothing", name: "Clothing and protective gear", short: "Clothing",
    words: "stiefel|handschuh|uniform|jacke|hosen?(?!\\p{L})|hemd|bluse|t-?shirt|shirt|pullover|polo(?!\\p{L})|kappen?(?!\\p{L})|krawatte|gürtel|barett|schuhe?(?!\\p{L})|schutzanzug",
    within: "bekleid|kleidung|stiefel|handschuh|uniform|jacken?(?!\\p{L})|hosen?(?!\\p{L})|(?<!wil)helme?(?!ut|i|\\p{L})|schutzanzüge|shirts?(?!\\p{L})" },
  { id: "honours", name: "Comradeship and honours", short: "Comradeship",
    words: "kranz|kränze|ehrung|ehren(?!amt)|geschenk|präsent|jubil|geburtstag|begräb|beerdig|trauer|bestattung|hochzeit|urkunde|pokal|medaille|ausflug|weihnachtsfeier|kamerad|florian|nachruf|parte(?!\\p{L})",
    within: "ehrung|geschenk|kranz(?!\\p{L})|ausflug|feiern?(?!\\p{L})", weak: "blumen|gärtner|florist|gutschein" },
  { id: "events", name: "Festivals and events", short: "Festivals", words: fete, within: feteWithin },
  { id: "training", name: "Training and competitions", short: "Training",
    words: "kurs(?!\\p{L})|kursgeb|kurskost|kursbeitr|kurse(?!\\p{L})|lehrgang|lehrgäng|ausbildung|fortbildung|schulung|seminar|nenngeld|startgeld", within: "bewerbe?s?(?!\\p{L})|lehrgang|ausbildung|leistungsabzeichen|bewerbsgr", weak: "übung" },
  { id: "equipment", name: "Equipment: purchase, checks, repairs", short: "Equipment", words: "atemschutz|schlauch|schläuche|pumpe|funk(?!t)|pager|melder|meldeempf|werkzeug|gerät(?!ehaus)|lampe|leuchte|scheinwerfer|akku|löscher|löschmittel|schaummittel|seil(?!b)|säge|maske(?!nb)|hydraul|strahlrohr|armatur|kuppl|aggregat|stromerz|notstrom|generator|ausrüst|verbandsmaterial|erste.hilfe|defi|ölbinde|bindemittel|steckleiter|schiebeleiter|leiterpr|dräger|rosenbauer|stihl|husqvarna|holmatro",
    within: "schlauch|schläuche|pumpen?(?!\\p{L})|funkger|werkzeug|löscher|ausrüstung|stromerzeuger|(?<!be)leuchten?(?!\\p{L})|lampen?(?!\\p{L})|sägen?(?!\\p{L})|geräte?n?(?!\\p{L})" },
  { id: "office", name: "Office, phone and internet", short: "Office",
    words: "telefon|handy|internet|a1(?![\\p{L}\\d])|magenta|druckkost|drucksort|drucker|druckerei|papier|kopier|toner|tinte|büro|software|homepage|website|webseite|domain|hosting|laptop|computer|notebook|monitor|bildschirm|edv|ordner(?!d)|briefpapier|kuvert|festnetz", within: "telefon|drucker|papier(?!\\p{L})" },
  { id: "station", name: "Fire station", words: "strom(?!erz|agg)|heiz|fernwärme|gas(?!\\p{L})|erdgas|wasser(?!wehr|sch|spend)|abwasser|kanal|müll|rauchfang|miete|pacht|reinigung|putz|elektri|elektro|installat|möbel|küche|sessel|tischler|farbe|maler|anstrich|ausmalen|schlosser|schlüssel(?!anh)|garag|rolltor|sektionaltor|dach|fenster|fliesen|boden|zaun|pflaster|asphalt|beton|baumeister|umbau|zubau|sanierung|renovier|kaffeemasch|geschirrsp|kühlschrank|waschmasch|beleuchtung",
    within: "garagentor|heizung|heizöl|reinigung", weak: "feuerwehrhaus|feuerwehrzentrale|ff-?haus|gerätehaus|zeughaus|rüsthaus" },
  { id: "fees", name: "Insurance, fees and dues", short: "Fees",
    words: "versicher|gebühr|spesen|zinsen|sollzins|kest(?!\\p{L})|konto|beitrag|beiträge|steuer(?![gu])|porto|briefmark|abgabe|bank(?!\\p{L})|bankspes|bankgeb|bankomat|sumup|paypal|kartenterminal|kammer|gericht|notar",
    within: "versicherung|gebühr(?:en)?(?!\\p{L})|beitrag(?!\\p{L})|beiträge|spesen(?!\\p{L})|steuer(?!\\p{L})|abgaben?(?!\\p{L})" },
  { id: "food", name: "Food and drinks", words: "getränk|bier(?!b|t)|weine?(?!\\p{L})|weingut|jause|verpfleg|essen(?!\\p{L})|mittagessen|abendessen|gasthaus|gasthof|gasthaus|gastwirt|gastro|restaurant|wirt(?!sch)|pizz|kebab|catering|metzger|fleisch|wurst|würst|bäcker|brot|gebäck|semmel|lebensmittel|(?:euro|inter)?spar(?!\\p{L})|billa|hofer(?!\\p{L})|lidl|penny|metro(?!\\p{L})|transgourmet|unimarkt|adeg|kaffee|kuchen|torte|eis(?!\\p{L})|obst|mineral|limo|saft|becher|geschirr|serviett|konditor",
    within: "verpflegung|getränke?|jause|bier(?!\\p{L})|wurst|fleisch|semmeln?(?!\\p{L})" },
  { id: "other", name: "Other expenses", words: "spende|" + back + "|divers|sonstig" },
];
/** @type {Group[]} */
const cameFrom = [
  { id: "donations", name: "Donations", words: "spende|haussammlung|gönner", within: "(?<!papier|eisen|schrott|stoff|baum)sammlung|spenden?(?!\\p{L})" },
  { id: "sponsors", name: "Sponsoring and advertising", short: "Sponsoring", words: "sponsor|werbung|inserat|werbebanner|werbetafel", within: "sponsoring|inserat" },
  { id: "operations", name: "Cost reimbursements and refunds", short: "Reimbursements",
    words: "kostenersatz|kostenersätz|ersatz(?!t)|einsatz(?!bekl)|verrechn|" + back + "|gutschrift|refund|entschädig|vergütung|schadenersatz", within: "kostenersatz|vergütung|(?<!zins)gutschrift" },
  { id: "grants", name: "Grants from the municipality and the state", short: "Grants",
    words: "förder|subvention|zuschuss|zuschüsse|zuwendung|katastrophenfonds|kat-?fonds|landesregierung|amt der", within: "förderung|subvention|zuschuss|fonds(?!\\p{L})", weak: "gemeinde|marktgemeinde|stadtgemeinde|landes|land(?!\\p{L})|bund(?!\\p{L})|bundes|lfv|lfk|afk|bfk" },
  { id: "sales", name: "Sales and rentals", short: "Sales", words: "vermiet|miete|schrott|altpapier|alteisen|altmetall", within: "verleih", weak: "verkauf|verkäufe|erlös|getränk" },
  { id: "events", name: "Festivals and events", short: "Festivals", words: fete + "|standgeb|getränkeverk", within: feteWithin + "|feiern?(?!\\p{L})" },
  { id: "members", name: "Membership fees", words: "mitgliedsbeitr|mitgliedschaft|mitglieder", within: "mitgliedsbeitr" },
  { id: "other", name: "Other income", words: "zins|habenzins|sparbuch|divers|sonstig", within: "zinsen" },
];
const reading = (/** @type {string | undefined} */ start, /** @type {string | undefined} */ within) =>
  start || within ? new RegExp([start && "(?<!\\p{L})(?:" + start + ")", within].filter(Boolean).join("|"), "iu") : null;
const prepared = (/** @type {Group[]} */ groups) => groups.map((group) => ({ id: group.id, strong: reading(group.words, group.within), weak: reading(group.weak, group.weakWithin) }));
const sides = { in: { groups: cameFrom, tests: prepared(cameFrom) }, out: { groups: spentFor, tests: prepared(spentFor) } };

/** The groups of one side, "in" for income and "out" for expenses, in the order they are offered in. */
export const groupsOf = (/** @type {"in" | "out"} */ side) => sides[side].groups;
/** Every group somebody can choose (server/report_groups.go has the same ones). */
export const groupIDs = [...new Set([...cameFrom, ...spentFor].map((group) => group.id))].sort();
/** @param {"in" | "out"} side @param {string} text */
export function groupByWords(side, text) {
  if (!text) return "";
  const { tests } = sides[side];
  return (tests.find((group) => group.strong?.test(text)) || tests.find((group) => group.weak?.test(text)))?.id || "";
}

// What a booking adds to its side: money that went back lowers the income, so income less expenses is what the balance grew by.
const lowers = new Set(["refund", "deposit-return"]);
/** @param {Row} row @returns {{ side: "in" | "out", amount: number } | null} null for an entry that moves no money of the cashbook */
export function shareOf(row) {
  const flow = flowOf(row);
  if (!flow) return null;
  return flow > 0 || lowers.has(row.Kind) ? { side: "in", amount: flow } : { side: "out", amount: -flow };
}

// The same words without what changes from one booking to the next: numbers, months and signs.
const months = "jänner|januar|feber|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember";
const plain = (/** @type {string} */ text) =>
  text.toLocaleLowerCase("de").replace(new RegExp("(?<!\\p{L})(?:" + months + ")(?!\\p{L})", "gu"), " ").replace(/[^\p{L}]+/gu, " ").trim();
// What is kept by a booking's ID: an ID may be called like something every object has.
const by = (/** @type {Record<string, any>} */ kept, /** @type {string} */ id) => (Object.hasOwn(kept, id) ? kept[id] : undefined);
/** The group somebody chose for a booking, or "". @param {{ chosen?: Record<string, string> }} book @param {string} id @returns {string} */
export const chosenFor = ({ chosen = {} }, id) => by(chosen, id) || "";
const ofKind = { donation: "donations", payment: "sponsors", presale: "events", card: "events", deposit: "events", "deposit-return": "events", fee: "fees" };

/**
 * One cashbook's bookings, each with its side, amount, group and how that was found: "chosen", "category", "kind", "alike" (one with
 * the same words was chosen), "words", or "" for one without a group. A category is a group of its own, by its name.
 * @param {{ rows: Row[], chosen?: Record<string, string>, assigned?: Record<string, unknown> }} book
 * @param {(row: Row) => string} partner whom a booking is with @param {Map<string, string>} [learned] of learnedFrom()
 */
export function groupedBookings(book, partner, learned = new Map()) {
  const { rows, assigned = {} } = book, byID = new Map(rows.map((r) => [r.ID, r]));
  return rows.flatMap((row) => {
    const share = shareOf(row);
    if (!share) return [];
    const { side } = share, { Label = "", Note = "", Category = "", Reference = "", Allocations } = row.Data, name = partner(row), chosen = chosenFor(book, row.ID);
    const found = (/** @type {string} */ group, /** @type {string} */ how) => [{ row, ...share, partner: name, group, by: group ? how : "" }];
    if (chosen) return found(chosen, "chosen");
    if (Category.trim()) return found(named(side, Category.trim()), "category");
    if (ofKind[row.Kind]) return found(ofKind[row.Kind], "kind");
    if (by(assigned, row.ID) || Reference === "event-handover" || row.Kind === "refund") return found("events", "kind");
    const alike = learned.get(side + "|" + plain(Label));
    if (alike) return found(alike, "alike");
    // A repayment is for what was laid out.
    const repaid = row.Kind === "reimbursement" ? [Reference, ...Object.keys(Allocations || {})].map((id) => byID.get(id)?.Data.Label) : [];
    for (const text of [Label, ...repaid, name, Note]) {
      const group = groupByWords(side, text || "");
      if (group) return found(group, "words");
    }
    return found(learned.get(side + "||" + plain(name)) || "", "alike");
  });
}
// A category that is called like a group is that group, however it is written. With a year or a month it is one of its own.
const spelled = (/** @type {string} */ text) => text.toLocaleLowerCase("de").replace(/[^\p{L}\d]+/gu, " ").trim();
export const named = (/** @type {"in" | "out"} */ side, /** @type {string} */ category) =>
  groupsOf(side).find(({ name }) => [name, translatedIn("de", name)].some((text) => spelled(text) === spelled(category)))?.id || "=" + category;

/**
 * What somebody's choices say about bookings like these: the same words have the same group. So has whom a booking is with,
 * once two of theirs got it and none another one: a shop sells for more than one group.
 * @param {{ rows: Row[], chosen?: Record<string, string> }[]} books the latest last @param {(rows: Row[]) => (row: Row) => string} partnerIn
 */
export function learnedFrom(books, partnerIn) {
  const learned = new Map(), partners = new Map();
  for (const book of books) {
    const partner = partnerIn(book.rows);
    for (const row of book.rows) {
      const group = chosenFor(book, row.ID), share = group ? shareOf(row) : null;
      if (!share) continue;
      const text = plain(row.Data.Label || ""), name = plain(partner(row) || "");
      if (text) learned.set(share.side + "|" + text, group);
      if (name) partners.set(share.side + "||" + name, [...(partners.get(share.side + "||" + name) || []), group]);
    }
  }
  for (const [key, groups] of partners) if (groups.length > 1 && new Set(groups).size === 1) learned.set(key, groups[0]);
  return learned;
}

/**
 * The groups of one side with their sums, the largest first and what has no group last, as "".
 * @param {ReturnType<typeof groupedBookings>} bookings @param {"in" | "out"} side
 */
export function groupSums(bookings, side) {
  const sums = new Map();
  for (const { group, amount } of bookings.filter((b) => b.side === side)) {
    const key = group === "other" ? "" : group, known = sums.get(key) || { group: key, amount: 0, count: 0 };
    sums.set(key, { group: key, amount: known.amount + amount, count: known.count + 1 });
  }
  return [...sums.values()].sort((a, b) => Number(!a.group) - Number(!b.group) || b.amount - a.amount);
}
/** What a group is called: one of these, or a category by its own name. @param {"in" | "out"} side @param {string} id */
export const groupName = (side, id) => (id.startsWith("=") ? id.slice(1) : (groupsOf(side).find((group) => group.id === (id || "other")) || { name: id }).name);
