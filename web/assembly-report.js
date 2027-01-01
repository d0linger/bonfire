// @ts-check
// The report for the general assembly: where the year's money came from and what it was spent on, in figures and bars that
// members understand, on the screen, large for the projector, as a PDF or as an Excel file. The bookings are sorted into
// groups by their words (report-groups.js); the rest gets its group with a tap. Loaded when it is opened (app.js).
import { appNamed, dat, download, esc, eur, interfaceLanguage, onDemand, openingState, own, partnerNames, plainName, spokenDay, spokenSpan, today, translatedIn, verbatim } from "./shared.js";
import { chosenFor, groupedBookings, groupName, groupsOf, groupSums, learnedFrom } from "./report-groups.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {"in" | "out"} Side
 * @typedef {{ ID: string, Name: string, Starts: string, Ends: string, Closed: boolean }} Year
 * @typedef {{ ID: string, Name: string, General: boolean, Accounts: boolean, ReceiptsCents?: number, PaidCents?: number, OutstandingCents?: number }} Space
 * @typedef {{
 *   ID: string, Name: string, Space: string, Part?: string, General: boolean, Ledger?: boolean, Documented?: boolean, Workspaces?: string[], Cashbook?: string,
 *   Opening?: number | null, Actual?: number | null, OpeningElsewhere?: number, Lines?: { Event: string }[] | null,
 * }} Balance an account of the year, or the total of a cashbook kept without accounts, whose ID is the cashbook's (server/fire_accounts.go)
 * @typedef {{ event: Space, rows: Row[], assigned: Record<string, unknown>, chosen: Record<string, string> }} Book
 * @typedef {{ year: Year, books: Book[], events: Space[], balances: Balance[] }} YearBooks a fiscal year as the server holds it
 * @typedef {ReturnType<typeof groupedBookings>[number] & { book: Book }} Grouped
 */

const sides = /** @type {Side[]} */ (["in", "out"]);
const headings = { in: "Where the money came from", out: "What we spent it on" };
const added = (/** @type {(number | null | undefined)[]} */ amounts) =>
  amounts.length && amounts.every((v) => v != null) ? amounts.reduce((/** @type {number} */ n, v) => n + Number(v), 0) : null;

// What the cashbooks began with: their opening balances, or what was on the accounts that a book kept as a total documents.
// Cashbooks that share such an account have one name in Cashbook, and their accounts hold the money of them all.
function openingOf(/** @type {Book[]} */ books, /** @type {Balance[]} */ balances, /** @type {string} */ until) {
  const begun = books.map(({ event, rows }) => ({
    ...openingState(event, rows.filter((r) => !r.Data.Retired && (!r.Data.Date || r.Data.Date <= until))),
    used: books.length === 1 || rows.some((r) => r.Data.Amount), cashbook: balances.find((b) => b.ID === event.ID)?.Cashbook || event.ID,
  }));
  if (begun.some(({ duplicate }) => duplicate)) return null;
  return added([...new Set(begun.map(({ cashbook }) => cashbook))].flatMap((cashbook) => {
    const together = begun.filter((b) => b.cashbook === cashbook), stated = together.flatMap(({ start }) => start ?? []), used = together.filter((b) => b.used || b.start != null);
    if (stated.length && stated.length === used.length) return stated;
    // What a workspace with accounts of its own has on them is not the cashbook's.
    const held = added(balances.filter((b) => b.Documented && b.Cashbook === cashbook).map((b) => (b.Opening == null ? null : b.Opening - (b.OpeningElsewhere || 0))));
    // A further cashbook that was never used says nothing.
    return used.length || held != null ? [held] : [];
  }));
}

/**
 * What the report says of a fiscal year, up to its last day or, while it runs, up to today.
 * @param {YearBooks} shown @param {Map<string, string>} [learned] @param {string} [now]
 */
export function yearReport({ year, books, balances }, learned, now = today()) {
  const until = year.Closed || now > year.Ends || now < year.Starts ? year.Ends : now;
  /** @type {Grouped[]} */
  const bookings = books.flatMap((book) => groupedBookings(book, partnerNames(book.rows), learned).map((b) => ({ ...b, book })))
    .filter(({ row }) => String(row.Data.Date) <= until).sort((a, b) => String(a.row.Data.Date).localeCompare(String(b.row.Data.Date)));
  const sum = (/** @type {Side} */ side) => bookings.reduce((n, b) => n + (b.side === side ? b.amount : 0), 0);
  const opening = openingOf(books, balances, until), income = sum("in"), spent = sum("out");
  // Documented accounts hold the money of the cashbook total beside them: it counts once, as that total.
  const accounts = balances.filter((b) => !b.Documented && (b.General || b.Ledger || !b.Space)), cashbooks = new Set(books.map(({ event }) => event.ID));
  // An account with money of an event on it says nothing of the cashbooks alone, nor does a total without what one of them has elsewhere.
  const mixed = balances.some((b) => b.Lines?.some(({ Event }) => cashbooks.has(Event) === !!b.Documented) && (b.Documented || accounts.includes(b)));
  return {
    year, until, bookings, accounts, opening, income, spent,
    groups: { in: groupSums(bookings, "in"), out: groupSums(bookings, "out") },
    closing: opening == null ? null : opening + income - spent,
    counted: until === year.Ends && !mixed ? added(accounts.map((b) => b.Actual)) : null,
  };
}
/** @typedef {ReturnType<typeof yearReport>} Report */

const signed = (/** @type {number} */ cents, /** @type {string} */ sign) => (cents < 0 ? (sign === "+" ? "−" : "+") : sign) + " " + eur(Math.abs(cents));
const money = (/** @type {number | null | undefined} */ cents) => (cents == null ? "—" : eur(cents));
/** The four figures on top: what there was, what came, what went and what is left. @param {Report} report @param {string} language */
const tiles = ({ year, until, opening, income, spent, closing }, language) => [
  { label: "Balance on " + verbatim(spokenDay(year.Starts, language)), text: money(opening), tone: "" },
  { label: "Income", text: signed(income, "+"), tone: "in" },
  { label: "Expenses", text: signed(spent, "−"), tone: "out" },
  { label: "Balance on " + verbatim(spokenDay(until, language)), text: money(closing), tone: "last" },
];
/** What the figures do not say by themselves. @param {Report} report @param {string} language */
function remarks({ year, until, closing, counted }, language) {
  const off = closing == null || counted == null ? 0 : counted - closing;
  return [
    ...(year.Closed ? [] : ["Provisional: this fiscal year is not closed yet."]),
    ...(off ? ["On " + verbatim(spokenDay(until, language)) + ", " + money(counted) + " were on hand: " + eur(Math.abs(off)) + (off < 0 ? " less" : " more") + " than the books say."] : []),
  ];
}
/** Each group with its sum and the length of its bar, on one scale for both sides. @param {Report} report @param {Side} side */
function bars({ groups }, side) {
  const most = Math.max(1, ...sides.flatMap((each) => groups[each].map(({ amount }) => amount)));
  return groups[side].map(({ group, amount, count }) => ({ group, name: groupName(side, group), own: group.startsWith("="), amount, count, share: Math.max(0, amount) / most }));
}

// How many bookings got their group without anybody saying it.
const recognized = (/** @type {Grouped[]} */ bookings) => bookings.filter(({ by }) => by && !["chosen", "category"].includes(by)).length;

// The year beside the two before it, its events and its accounts: each table with its columns, its rows and whose words they are.
const eventResult = (/** @type {Space} */ e) => (e.ReceiptsCents ?? 0) - (e.PaidCents ?? 0) - (e.OutstandingCents ?? 0);
/** @param {Report[]} reports the latest first @param {YearBooks} shown */
export function comparison(reports, shown) {
  const names = reports.map(({ year }) => ({ own: year.Name }));
  /** @type {{ title: string, head: (string | { own: string })[], rows: { name: string | { own: string }, cells: (number | null | undefined)[] }[], note?: string }[]} */
  const tables = [];
  const line = (/** @type {string | { own: string }} */ name, /** @type {(r: Report) => number | null} */ pick) => ({ name, cells: reports.map(pick) });
  if (reports.length > 1) {
    tables.push({ title: "The years side by side", head: ["Cashbook", ...names], rows: [
      line("Opening balance", (r) => r.opening), line("Income", (r) => r.income), line("Expenses", (r) => r.spent),
      line("Net result", (r) => r.income - r.spent), line("Closing balance", (r) => r.closing),
    ] });
    for (const side of sides) {
      const groups = [...new Set(reports.flatMap((r) => r.groups[side].map(({ group }) => group)))].sort((a, b) => Number(!a) - Number(!b));
      if (groups.length) tables.push({ title: headings[side], head: ["Group", ...names], rows: groups.map((group) =>
        line(group.startsWith("=") ? { own: groupName(side, group) } : groupName(side, group), (r) => r.groups[side].find((g) => g.group === group)?.amount ?? 0)) });
    }
  }
  const events = shown.events.filter((e) => e.ReceiptsCents != null);
  // As the event list counts it: unreimbursed expenses lower the result.
  if (events.length) tables.push({ title: "Events", head: ["Event", "Receipts", "Costs", "Unreimbursed expenses", "Result"], note: "Event results include the cashbook bookings assigned to them.",
    rows: events.map((e) => ({ name: { own: e.Name }, cells: [e.ReceiptsCents, e.PaidCents, e.OutstandingCents ?? 0, eventResult(e)] })) });
  // Once a balance of them is recorded, the accounts a cashbook documents stand there instead of its total.
  const stated = (/** @type {Balance} */ b) => b.Opening != null || b.Actual != null, apart = new Set(shown.balances.filter((b) => b.Documented && stated(b)).flatMap((b) => b.Workspaces || []));
  const accounts = shown.balances.filter((b) => (b.Documented ? b.Workspaces?.some((id) => apart.has(id)) : reports[0].accounts.includes(b) && !apart.has(b.ID)));
  if ((accounts.length > 1 || apart.size) && accounts.some(stated)) tables.push({ title: "Balances per account", head: ["Account", "Opening balance", "Closing balance"],
    rows: accounts.map((b) => ({ name: accountName(b), cells: [b.Opening, b.Actual] })) });
  return tables;
}
// An account is named with its workspace, unless that is the cashbook BONFIRE named. A total and what has no account are called so.
const parts = /** @type {Record<string, string>} */ ({ total: "Total balance", unassigned: "Without account assignment" });
function accountName(/** @type {Balance} */ { Name, Space, General, Part = "" }) {
  const unnamed = appNamed({ General, Name: Space }), suffix = " · " + Space;
  if (parts[Part]) return (unnamed ? Space : verbatim(Space)) + " · " + parts[Part];
  return { own: unnamed && Name.endsWith(suffix) ? Name.slice(0, -suffix.length) : Name };
}

// Over the whole screen where the browser allows it, else over its window. Esc or the button ends it.
function large(/** @type {HTMLElement} */ sheet, /** @type {boolean} */ on) {
  sheet.classList.toggle("large", on);
  if (on) {
    sheet.onfullscreenchange = () => sheet.classList.toggle("large", document.fullscreenElement === sheet);
    sheet.requestFullscreen?.().catch(() => {});
    /** @type {HTMLElement} */ (sheet.querySelector(".assembly-end")).focus();
  } else if (document.fullscreenElement === sheet) document.exitFullscreen().catch(() => {});
}
// Where it only covers the window, Esc would close the report's dialog behind it.
const watched = new WeakSet();
function endsFirst(/** @type {HTMLDialogElement} */ dialog) {
  if (watched.has(dialog)) return;
  watched.add(dialog);
  dialog.addEventListener("cancel", (event) => {
    const sheet = /** @type {HTMLElement | null} */ (dialog.querySelector(".assembly-page.large"));
    if (!sheet) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    large(sheet, false);
  }, true);
}

/**
 * @typedef {{ api: (path: string, body?: unknown) => Promise<any>, action: (run: () => unknown) => Promise<void>, dialog: HTMLDialogElement,
 *   show: (title: string, content: string) => void, lines: (rows: Row[]) => any[] }} Page what the page lends the report
 */
/** @typedef {{ years: YearBooks[], page: Page, reports: Report[] }} Open the report's year and the ones before it, the latest first */

/** @param {YearBooks[]} years the year of the report and the ones before it, the latest first @param {Page} page */
export function openAssemblyReport(years, page) {
  endsFirst(page.dialog);
  showReport({ years, page, reports: reportsOf(years) });
}
function reportsOf(/** @type {YearBooks[]} */ years) {
  const learned = learnedFrom(years.flatMap(({ books }) => books).reverse(), partnerNames);
  return years.map((each) => yearReport(each, learned));
}
const profileOf = (/** @type {YearBooks} */ { books }) => books.flatMap(({ rows }) => rows).find((r) => r.Kind === "organization")?.Data;
const title = (/** @type {string | { own: string }} */ text) => (typeof text === "string" ? esc(text) : own(text.own));
const groupTitle = (/** @type {Side} */ side, /** @type {string} */ group) => (group.startsWith("=") ? own(groupName(side, group)) : esc(groupName(side, group)));

/** @param {Grouped[]} bookings */
function groupsNote(bookings) {
  const all = bookings.length, missing = bookings.filter((b) => !b.group).length;
  if (!all) return "There are no bookings yet.";
  const told = !missing ? all === 1 ? "The only booking has a group." : "All " + all + " bookings have a group, " + recognized(bookings) + " of them found by BONFIRE itself."
    : missing === 1 ? "1 of " + all + " bookings has no group yet and counts as “Other”." : missing + " of " + all + " bookings have no group yet and count as “Other”.";
  return "<span>" + told + '</span> <button type="button" class="text-button" data-assembly="groups">' + (missing ? "Choose their groups" : "Look at the groups") + "</button>";
}
const tableOf = (/** @type {ReturnType<typeof comparison>[number]} */ { title: caption, head, rows, note }) =>
  "<h3>" + esc(caption) + '</h3><div class="list"><table><thead><tr>' + head.map((text, i) => '<th scope="col"' + (i ? ' class="num"' : "") + ">" + title(text) + "</th>").join("") + "</tr></thead><tbody>" +
  rows.map((row) => '<tr><th scope="row">' + title(row.name) + "</th>" + row.cells.map((cents) => '<td class="num">' + money(cents) + "</td>").join("") + "</tr>").join("") +
  "</tbody></table></div>" + (note ? '<p class="muted">' + esc(note) + "</p>" : "");

/** @param {Open} open */
function showReport(open) {
  const { page, years: [shown], reports } = open, [report] = reports, language = interfaceLanguage(), name = verbatim(shown.year.Name), profile = profileOf(shown);
  const list = (/** @type {Side} */ side) => "<div><h3>" + headings[side] + "</h3>" + (report.groups[side].length
    ? '<ul class="' + side + '">' + bars(report, side).map((g) => "<li><span>" + groupTitle(side, g.group) + "</span><b>" + eur(g.amount) + '</b><i data-share="' + g.share + '"></i></li>').join("") + "</ul>"
    : '<p class="muted">' + (side === "in" ? "No income yet." : "No expenses yet.") + "</p>") + "</div>";
  const tables = comparison(reports, shown);
  page.show("Report for the general assembly · " + name,
    '<div class="assembly-report"><div class="assembly-page"><h2>' + esc("Cash report " + name) + '</h2><p class="muted">' +
      [profile?.Label && own(profile.Label), own(spokenSpan(shown.year.Starts, report.until, language))].filter(Boolean).join(" · ") + "</p>" +
      '<div class="assembly-figures">' + tiles(report, language).map((t) => '<p class="' + t.tone + '"><span>' + esc(t.label) + "</span><b>" + t.text + "</b></p>").join("") + "</div>" +
      '<div class="assembly-groups">' + sides.map(list).join("") + "</div>" +
      remarks(report, language).map((text) => '<p class="muted">' + esc(text) + "</p>").join("") +
      '<button type="button" class="secondary assembly-end" data-assembly="end">Back</button></div>' +
      '<div class="assembly-foot"><p>' + groupsNote(report.bookings) + "</p>" +
      '<div class="actions"><button type="button" class="secondary" data-assembly="large">Show large</button><button type="button" class="secondary" data-assembly="excel">Excel</button><button type="button" data-assembly="pdf">Save as PDF</button></div></div>' +
      (tables.length ? '<details class="assembly-compare"><summary>' + (reports.length > 1 ? "Compare with the years before" : "Events and accounts") + "</summary>" + tables.map(tableOf).join("") + "</details>" : "") +
      "</div>");
  page.dialog.classList.add("wide-dialog", "print-report");
  const root = /** @type {HTMLElement} */ (page.dialog.querySelector(".assembly-report")), sheet = /** @type {HTMLElement} */ (root.querySelector(".assembly-page"));
  for (const bar of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll("[data-share]"))) bar.style.setProperty("--share", Number(bar.dataset.share) * 100 + "%");
  // Shown large, everything stays on one screen: the longer list says how high a line can be.
  sheet.style.setProperty("--lines", String(Math.max(3, ...sides.map((side) => report.groups[side].length))));
  root.addEventListener("click", (event) => {
    const act = /** @type {HTMLElement} */ (event.target).closest?.("[data-assembly]")?.getAttribute("data-assembly");
    if (act === "groups") showGroups(open);
    else if (act === "large" || act === "end") large(sheet, act === "large");
    else if (act) page.action(() => save(open, act));
  });
}

/** @param {Open} open @param {string} kind */
async function save({ page, years: [shown], reports }, kind) {
  const [report] = reports, language = interfaceLanguage(), t = (/** @type {string} */ text) => translatedIn(language, text), profile = profileOf(shown);
  const content = {
    title: t("Cash report " + verbatim(shown.year.Name)), subtitle: spokenSpan(shown.year.Starts, report.until, language), organization: profile?.Label || "", logo: profile?.File || "",
    tiles: tiles(report, language).map((tile) => ({ ...tile, label: t(tile.label) })),
    sides: sides.map((side) => ({ side, heading: t(headings[side]), groups: bars(report, side).map((g) => ({ ...g, name: g.own ? g.name : t(g.name) })) })),
    notes: remarks(report, language).map(t),
  };
  const file = plainName(content.title + (kind === "pdf" ? ".pdf" : ".xlsx")), maker = await onDemand("export");
  if (kind === "pdf") {
    const word = (/** @type {string | { own: string }} */ text) => (typeof text === "string" ? t(text) : text.own);
    const tables = comparison(reports, shown).map(({ title, head, rows, note }) => ({ title: t(title), head: head.map(word), rows: rows.map((row) => [word(row.name), ...row.cells.map(money)]), note: note ? t(note) : "" }));
    return download(maker.assemblyReport({ ...content, tables }, { language }), file);
  }
  return download(maker.assemblySheet({ ...content, opening: report.opening, starts: shown.year.Starts, until: report.until, bookings: sheetLines(report, page.lines, t) }, { language }), file);
}
/**
 * The bookings as the Excel file lists them, each with its group.
 * @param {Report} report @param {Page["lines"]} linesOf the lines of a cashbook's bookings @param {(text: string) => string} t
 */
export function sheetLines({ bookings }, linesOf, t) {
  const lines = new Map([...new Set(bookings.map(({ book }) => book))].flatMap(({ event, rows }) => linesOf(rows).map((line) => [keyIn(event, line.id), line])));
  return bookings.map((b) => ({ ...lines.get(keyOf(b)), side: b.side, amount: b.amount, group: b.group.startsWith("=") ? groupName(b.side, b.group) : t(groupName(b.side, b.group)) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
}

// A booking's ID is its own within its workspace alone.
const keyIn = (/** @type {Space} */ event, /** @type {string} */ id) => event.ID + " " + id;
const keyOf = (/** @type {Grouped} */ { row, book }) => keyIn(book.event, row.ID);
const option = (/** @type {{ id: string, name: string }} */ group, /** @type {string} */ selected) => '<option value="' + group.id + '"' + (group.id === selected ? " selected" : "") + ">" + esc(group.name) + "</option>";
const entry = (/** @type {Grouped} */ b, /** @type {string} */ control) =>
  '<li data-booking="' + esc(keyOf(b)) + '"><p><b>' + (b.row.Data.Label ? own(b.row.Data.Label) : "Without a description") + "</b> <b>" + (b.side === "out" ? "−" : "") + eur(b.amount) + '</b></p><p class="muted">' +
  dat(b.row.Data.Date) + (b.partner ? " · " + own(b.partner) : "") + "</p>" + control + "</li>";
/** The three groups a side uses most. @param {Report} report @param {Side} side */
function mostUsed({ groups }, side) {
  const all = groupsOf(side), used = groups[side].map(({ group }) => group).filter((id) => all.some((g) => g.id === id));
  return [...new Set([...used, ...(side === "in" ? ["events", "grants", "donations"] : ["station", "equipment", "vehicles"])])].slice(0, 3);
}
/** Those as buttons, then all the others in a list. @param {Grouped} b @param {string[]} first */
function chips(b, first) {
  const all = groupsOf(b.side), rest = all.filter((g) => !first.includes(g.id));
  return '<div class="assembly-chips" role="group" aria-label="Group">' + first.map((id) => {
    const group = /** @type {import("./report-groups.js").Group} */ (all.find((g) => g.id === id));
    return '<button type="button" class="preset" data-group="' + id + '" aria-pressed="' + (b.group === id) + '">' + esc(group.short || group.name) + "</button>";
  }).join("") + '<select aria-label="Another group"' + (rest.some((g) => g.id === b.group) ? ' class="chosen"' : "") + '><option value="">Other…</option>' + rest.map((g) => option(g, b.group)).join("") + "</select></div>";
}
/** The bookings of a group, each with the list of all groups. @param {Report} report @param {Side} side @param {string} group */
const inGroup = ({ bookings }, side, group) => bookings.filter((b) => b.side === side && (b.group === group || (!group && b.group === "other"))).map((b) => entry(b, '<select aria-label="Group">' +
  (b.group.startsWith("=") || !b.group ? '<option value="" selected>' + (b.group ? esc(verbatim(groupName(side, b.group))) : "No group yet") + "</option>" : "") +
  groupsOf(side).map((g) => option(g, b.group)).join("") + (b.by === "chosen" ? '<option value="">Let BONFIRE decide</option>' : "") + "</select>")).join("");
/** Each group of a side with its sum; its bookings are drawn once it is unfolded. @param {Report} report @param {Side} side @param {Set<string>} unfolded */
const groupFolds = (report, side, unfolded) => "<h3>" + headings[side] + "</h3>" + report.groups[side].map(({ group, amount, count }) => {
  const key = side + " " + group, open = unfolded.has(key);
  return '<details data-group-of="' + esc(key) + '"' + (open ? " open" : "") + "><summary><span>" + groupTitle(side, group) + "</span> <small>" +
    (count === 1 ? "1 booking" : count + " bookings") + "</small> <b>" + eur(amount) + "</b></summary><ul>" + (open ? inGroup(report, side, group) : "") + "</ul></details>";
}).join("");

/** @param {Open} open */
function showGroups(open) {
  const { page, years } = open, { year } = years[0], unfolded = /** @type {Set<string>} */ (new Set());
  // The buttons stay where they are, whatever is chosen with them.
  const first = { in: mostUsed(open.reports[0], "in"), out: mostUsed(open.reports[0], "out") };
  // What had no group when the list was opened stays on it, so that a tap can be corrected.
  const unsorted = open.reports[0].bookings.filter((b) => !b.group).map(keyOf);
  page.show("Groups for the report " + verbatim(year.Name),
    '<div class="assembly-choose"><p role="status" data-known></p><ul data-open></ul>' +
      '<details class="assembly-all"><summary>All groups with their bookings</summary><div data-all></div></details>' +
      '<p class="muted">' + (year.Closed ? "The bookings of the closed year stay as they are. BONFIRE keeps the group beside them." : "BONFIRE keeps the group beside the booking, which stays as it is.") + "</p>" +
      '<div class="actions"><button type="button" data-assembly="report">To the report</button></div></div>');
  const root = /** @type {HTMLElement} */ (page.dialog.querySelector(".assembly-choose")), part = (/** @type {string} */ key) => /** @type {HTMLElement} */ (root.querySelector("[data-" + key + "]"));
  // What is drawn again keeps the focus where it was: on the same choice of the same booking, or on the group the booking
  // was in, once it went into one that is folded.
  const draw = () => {
    const held = /** @type {HTMLElement | null} */ (root.querySelector(":focus")), key = held?.closest("[data-booking]")?.getAttribute("data-booking"), within = key && part("open").contains(held) ? "open" : "all";
    const fold = held?.closest("[data-group-of]")?.getAttribute("data-group-of");
    const [report] = open.reports, { bookings } = report, byKey = new Map(bookings.map((b) => [keyOf(b), b])), missing = bookings.filter((b) => !b.group).length;
    part("known").innerHTML = "<b>" + recognized(bookings) + " of " + bookings.length + " bookings</b> <span>were recognized by BONFIRE from their words.</span> <span>" +
      (!missing ? "Every booking has a group." : missing === 1 ? "One still has no group:" : missing + " still have no group:") + "</span>";
    part("open").innerHTML = unsorted.map((key) => byKey.get(key)).filter((b) => !!b).map((b) => entry(b, chips(b, first[b.side]))).join("");
    part("all").innerHTML = sides.map((side) => groupFolds(report, side, unfolded)).join("");
    const again = key && part(within).querySelector('[data-booking="' + CSS.escape(key) + '"] ' + (held?.dataset.group ? '[data-group="' + held.dataset.group + '"]' : "select"));
    const group = fold != null && (part("all").querySelector('[data-group-of="' + CSS.escape(fold) + '"] > summary') || part("all").querySelector("summary"));
    /** @type {HTMLElement | null} */ (again || group || null)?.focus();
  };
  // A choice shows at once. One the server did not take is taken back.
  const choose = async (/** @type {string} */ key, /** @type {string} */ group) => {
    const b = open.reports[0].bookings.find((each) => keyOf(each) === key);
    if (!b) return;
    const { chosen } = b.book, before = chosenFor(b.book, b.row.ID);
    const put = (/** @type {string} */ value) => {
      if (value) chosen[b.row.ID] = value;
      else delete chosen[b.row.ID];
      open.reports = reportsOf(years);
      if (root.isConnected) draw();
      else if (page.dialog.querySelector(".assembly-report")) showReport(open);
    };
    put(group);
    try {
      await page.api("report-groups", { Event: b.book.event.ID, Entry: b.row.ID, Group: group });
    } catch (err) {
      put(before);
      throw err;
    }
  };
  // One after the other, however fast they are tapped.
  let saved = Promise.resolve();
  const later = (/** @type {string} */ key, /** @type {string} */ group) => { saved = saved.then(() => page.action(() => choose(key, group))); };
  root.addEventListener("click", (event) => {
    const target = /** @type {HTMLElement} */ (event.target), chip = target.closest("[data-group]"), key = target.closest("[data-booking]")?.getAttribute("data-booking");
    if (target.closest('[data-assembly="report"]')) showReport(open);
    // A second tap takes the choice back.
    else if (chip && key) later(key, chip.getAttribute("aria-pressed") === "true" ? "" : chip.getAttribute("data-group") || "");
  });
  root.addEventListener("change", (event) => {
    const list = /** @type {HTMLSelectElement} */ (event.target), key = list.closest("[data-booking]")?.getAttribute("data-booking");
    if (key) later(key, list.value);
  });
  root.addEventListener("toggle", (event) => {
    const fold = /** @type {HTMLDetailsElement} */ (event.target), [, side, group] = /^(in|out) (.*)$/s.exec(fold.dataset.groupOf || "") || [];
    if (!side || fold.open === unfolded.has(side + " " + group)) return;
    if (fold.open) unfolded.add(side + " " + group);
    else unfolded.delete(side + " " + group);
    /** @type {HTMLElement} */ (fold.querySelector("ul")).innerHTML = fold.open ? inGroup(open.reports[0], /** @type {Side} */ (side), group) : "";
  }, true);
  draw();
}
