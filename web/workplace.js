import {
  LayoutDashboard,
  BookOpen,
  CalendarDays,
  ContactRound,
  HeartHandshake,
  Files,
  ClipboardCheck,
  QrCode,
  Settings2,
  Landmark,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Wallet,
  Menu,
  Laptop,
  CircleAlert,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  LogOut,
  CircleCheck,
  ListChecks,
  Plus,
  Camera,
  Flame,
  WifiOff,
  Database,
  Users,
  FileText,
  Activity,
  ChevronDown,
  Check,
  X,
  ArrowDown,
  ArrowUp,
  TriangleAlert,
  ArrowLeftRight,
  Image,
  Search,
  Smartphone,
  Paperclip,
  Pencil,
  Ellipsis,
  ListFilter,
} from "lucide";
import { closure, zeroStart } from "./context.js";
import { verbatim } from "./i18n.js";
import { partnerNames } from "./booking-filters.js";
import { expectedTransfers, overdueClaims, paymentDays } from "./sponsorship.js";
import {
  byName,
  financialLabel,
  eur,
  outgoing,
  eventStatementSummary,
  summary,
  sum,
  monthCount,
  monthlySummary,
  flowKinds,
  groups,
  types,
  poolCount,
  counted,
  cashAfterCount,
  pooledRevenue,
  openBills,
  documentedBookings,
  journalMatches,
  differingBalances,
  standingBalances,
} from "./domain.js";

const shapes = {
  LayoutDashboard,
  BookOpen,
  CalendarDays,
  ContactRound,
  HeartHandshake,
  Files,
  ClipboardCheck,
  QrCode,
  Settings2,
  Landmark,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Wallet,
  Menu,
  Laptop,
  CircleAlert,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  LogOut,
  CircleCheck,
  ListChecks,
  Plus,
  Camera,
  Flame,
  WifiOff,
  Database,
  Users,
  FileText,
  Activity,
  ChevronDown,
  Check,
  X,
  ArrowDown,
  ArrowUp,
  TriangleAlert,
  ArrowLeftRight,
  Image,
  Search,
  Smartphone,
  Paperclip,
  Pencil,
  Ellipsis,
  ListFilter,
};
export function icon(name) {
  return (
    '<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    shapes[name]
      .map(
        ([tag, attrs]) =>
          "<" +
          tag +
          " " +
          Object.entries(attrs)
            .map(([k, v]) => k + '="' + v + '"')
            .join(" ") +
          "/>",
      )
      .join("") +
    "</svg>"
  );
}
export const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
// Descriptions the application writes itself, by the kind of record it writes
// them for. Where one ends in a name the user chose, the two groups keep the
// application's wording and that name apart.
const written = {
  count: /^(?:Opening|Closing|Interim) count$/,
  supply: /^Change top-up$/,
  income: /^(?:Cash settlement for all wallets|(Bar settlement |Handover )(.+))$/,
  actual: /^Observed balance after the handover$/,
  opening: /^(?:Opening balance|Carry-forward from closing balance \S+|(Prior-year opening balance · )(.+))$/,
  dispatch: /^Receipt \S+$/,
  "import-source": /^Verified import source$/,
  original: /^Issue original$/,
};
// The user's own words — descriptions, names, notes — are shown exactly as
// written: the mark keeps the interface language, and the browser's page
// translation, from rewording them.
export const own = (value) => {
  const text = String(value ?? "");
  return text ? '<span translate="no">' + esc(text) + "</span>" : "";
};
// A record's description is the user's wording unless the application wrote it
// for that kind of record; only then does it follow the interface language.
// Income a user could word the same way counts as the application's only with
// the reference the server keeps for what the application booked.
const writtenBy = { "Bar settlement ": "wallet-settlement", "Handover ": "event-handover" };
const wording = (row) => {
  const found = written[row.Kind]?.exec(row.Data.Label);
  if (!found || row.Kind !== "income") return found;
  return row.Data.Reference === (found[1] ? writtenBy[found[1]] : "wallet-settlement-total") ? found : null;
};
export const appWorded = (row) => Boolean(wording(row));
export const described = (row) => {
  const found = wording(row);
  if (!found) return own(row.Data.Label);
  return found[2] === undefined ? esc(found[0]) : esc(found[1]) + own(found[2]);
};
// The paperclip of a booking with a receipt or an issued document.
export const documentMark = ' <span class="doc-mark" title="With a document">' + icon("Paperclip") + '<span class="visually-hidden">With a document</span></span>';
// The application names the general cashbook; every other workspace is named by its users.
export const appNamed = (workspace) =>
  Boolean(workspace.General) && workspace.Name === "General cashbook";
export const named = (workspace) =>
  appNamed(workspace) ? esc(workspace.Name) : own(workspace.Name);
// The same decisions as plain text, for places that cannot take markup: a
// sentence, a dialog title, a list entry or an attribute. verbatim() frames
// the name so that the wording around it is translated and the name is not.
export const describedText = (row) => {
  const found = wording(row);
  if (!found) return verbatim(row.Data.Label);
  return found[2] === undefined ? found[0] : found[1] + verbatim(found[2]);
};
export const namedText = (workspace) =>
  appNamed(workspace) ? workspace.Name : verbatim(workspace.Name);
export const modules = [
  ["Übersicht", "Overview", "LayoutDashboard"],
  ["Journal", "Cashbook", "BookOpen"],
  ["Veranstaltungen", "Events", "CalendarDays"],
  ["Kontakte", "Contacts", "ContactRound"],
  ["Spenden", "Donations", "HeartHandshake"],
  ["Dokumente", "Documents", "Files"],
  ["Perioden", "Closing", "ClipboardCheck"],
  ["Verwaltung", "Administration", "Settings2"],
];
export const eventTabs = [
  ["Veranstaltungen", "Overview"],
  ["Geldtaschen", "Wallets"],
  ["Zahlungen", "Payments and costs"],
  ["Preise", "Prices and printing"],
  ["Sponsoring", "Sponsors and invoices"],
];
export const onlineEventTabs = [
  ...eventTabs.filter(([page]) => page !== "Sponsoring"),
  ["Dokumente", "Documents"],
  ["Perioden", "Closing"],
];
export const adminTabs = [
  ["Verwaltung", "Organization"],
  ["Gerät & Sync", "Device and sync"],
  ["Datenaustausch", "Data exchange"],
];
export const consolePages = [
  ["Wallet list", "Wallet"],
  ["Feuerwehrkonten", "Landmark"],
  ["Backup", "Database"],
  ["Benutzer", "Users"],
  ["Audit-Log", "FileText"],
  ["Systemstatus", "Activity"],
  ["Erscheinungsbild", "Image"],
];
// Admin and Write keep the books of every workspace; users, backups, the
// system status and the protected reasons of decisions stay with Admin.
export const keepsBooks = (role) => role === "Admin" || role === "Write";
export const canOpenConsole = (p, role) =>
  consolePages.some(([key]) => key === p) &&
  (role === "Admin" ||
    (keepsBooks(role) && p === "Feuerwehrkonten") ||
    (["Write", "Read"].includes(role) && ["Audit-Log", "Wallet list"].includes(p)));
export const sectionOf = (p) =>
  p === "Geschäftsjahre" ||
  p === "Prüfprotokoll" ||
  consolePages.some(([key]) => key === p)
    ? "Verwaltung"
    : p === "Veranstaltungsliste"
      ? "Veranstaltungen"
      : eventTabs.some(([k]) => k === p)
        ? "Veranstaltungen"
        : adminTabs.some(([k]) => k === p) || p === "Einrichtung"
          ? "Verwaltung"
          : p === "Vorlagen"
            ? "Dokumente"
            : p;
export const titleOf = (p) =>
  ({"Wallet list": "Wallet list", Feuerwehrkonten: "Treasury accounts", Backup: "Backup", Benutzer: "Users", Systemstatus: "System status", Erscheinungsbild: "Appearance",
    "Audit-Log": "Audit log", Geschäftsjahre: "Fiscal years", "Konto und Sicherheit": "Account and security"}[p] ||
    modules.find(([k]) => k === sectionOf(p))?.[1] || p);
// The icon the navigation shows for a page, for the mark beside the page's
// name in the top bar; the building where the navigation has none.
export const pageIcon = (p) =>
  consolePages.find(([key]) => key === p)?.[1] ||
  modules.find(([key]) => key === sectionOf(p))?.[2] ||
  (p === "Konto und Sicherheit" ? "Settings2" : "Landmark");
export const route = (p, t, css = "secondary", ico = "") =>
  '<button type="button" class="' +
  css +
  '" data-page="' +
  esc(p) +
  '">' +
  (ico ? icon(ico) : "") +
  esc(t) +
  "</button>";
// A navigation entry is a link where its page has an address, so it also opens
// in a new tab or can be bookmarked; offline and before sign-in, where pages
// have none, it is a button. address(page) gives the address or "".
const pageEntry = (href, p, current, content) =>
  (href ? '<a href="' + esc(href) + '"' : '<button type="button"') +
  ' data-page="' +
  esc(p) +
  '"' +
  (current ? ' aria-current="page"' : "") +
  ">" +
  content +
  (href ? "</a>" : "</button>");
const noAddress = () => "";
export function navigation(
  page,
  user,
  role,
  active,
  online = false,
  expanded = false,
  personal = online,
  address = noAddress,
) {
  const main = modules.map(([p, t, i]) => pageEntry(address(p), p, active && sectionOf(page) === p, icon(i) + t));
  return (
    // Online, one search covers every workspace this account may open.
    (online
      ? '<button type="button" class="nav-search" data-act="globalSearch" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">' +
        icon("Search") +
        "Search everywhere<kbd>Ctrl K</kbd></button>"
      : "") +
    '<div class="nav-group">Workspace</div>' +
    main.slice(0, -1).join("") +
    '<div class="nav-tail"><div class="nav-group">Organization</div>' +
    (online
      ? '<details id="admin-navigation"' +
        (expanded ? " open" : "") +
        "><summary>" +
        icon("Settings2") +
        "<span>Administration<small>Operations, backups and system</small></span>" +
        icon("ChevronDown") +
        '</summary><div class="admin-links">' +
        [
          ...consolePages.filter(([key]) => canOpenConsole(key, role)),
          ["Verwaltung", "Settings2"],
        ]
          .map(([key, glyph]) =>
            pageEntry(
              address(key),
              key,
              key === page,
              icon(glyph) +
                esc({Verwaltung: "Organization", Benutzer: "Users", Feuerwehrkonten: "Fire brigade accounts", "Audit-Log": "Audit log", Systemstatus: "System status", Erscheinungsbild: "Appearance"}[key] || key),
            ),
          )
          .join("") +
        "</div></details>"
      : main.at(-1)) +
    '<div class="identity"><span class="avatar">' +
    esc((user || "BF").slice(0, 2).toUpperCase()) +
    "</span><span>" +
    (user ? own(user) : "BONFIRE") +
    "<small>" +
    esc(role || "Local workspace") +
    "</small></span></div>" +
    (personal
      ? '<button type="button" data-act="accountSecurity"' +
        (page === "Konto und Sicherheit" ? ' aria-current="page"' : "") +
        ">" +
        icon("Settings2") +
        "Account and security</button>"
      : "") +
    (active
      ? '<button type="button" data-act="lock">' +
        icon("LogOut") +
        (role && user ? "Sign out" : "Lock device") +
        "</button>"
      : "") +
    "</div>"
  );
}
// The pages the quick navigation at the bottom of a phone holds; the sidebar
// opens above it with the rest.
export const quickPages = ["Übersicht", "Journal", "Veranstaltungen"];
const tabIcon = (name) => '<span class="tab-icon">' + icon(name) + "</span>";
export function quickNavigation(page, record, address = noAddress) {
  const tab = ([p, t, i]) => pageEntry(address(p), p, sectionOf(page) === p, tabIcon(i) + "<span>" + t + "</span>");
  const [overview, cashbook, events] = quickPages.map((key) =>
    modules.find(([p]) => p === key),
  );
  return (
    tab(overview) +
    tab(cashbook) +
    (record
      ? '<button type="button" class="tab-record" data-act="quickRecord" aria-haspopup="dialog">' +
        tabIcon("Plus") +
        "<span>Record</span></button>"
      : "") +
    tab(events)
  );
}
export const moreLabel = () => tabIcon("Menu") + "<span>More</span>";
export const tabs = (list, page, address = noAddress) =>
  '<div class="tabs" aria-label="Sections">' +
  list.map(([p, t]) => pageEntry(address(p), p, page === p, t)).join("") +
  "</div>";
const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
export const dat = (d) =>
  d ? dateFmt.format(new Date(d.slice(0, 10) + "T12:00:00")) : "—";
export const recordKinds = (p, online = false) =>
  ({
    Kontakte: ["contact"],
    Spenden: ["donation"],
    Preise: ["price"],
    Sponsoring: ["sponsorship", "payment"],
    Zahlungen: online
      ? [...groups.Journal, "sponsorship", "payment", "donation"]
      : groups.Journal,
    Journal: online
      ? [...groups.Journal, "donation", "sponsorship", "payment"]
      : groups.Journal,
    Verwaltung: ["organization"],
  })[p] ||
  groups[p] ||
  [];
export { outgoing };
export function flowAmount(r) {
  return r.Data.Amount == null
    ? "—"
    : (outgoing(r) ? "−" : "") + eur(r.Data.Amount);
}
// opens: a click anywhere on a row opens its booking, as its button does.
export function ledger(rows, opens = false) {
  if (!rows.length)
    return '<p class="empty">No transactions recorded yet.</p>';
  const text = (r) => (opens ? '<button type="button" class="booking-description" data-show-booking="' + esc(r.ID) + '" aria-haspopup="dialog">' + described(r) + "</button>" : "<span>" + described(r) + "</span>");
  return (
    '<div class="list ledger-list' + (opens ? " opens" : "") + '"><table><thead><tr><th>Date</th><th>Description</th><th>Type</th><th class="num">Amount</th></tr></thead><tbody>' +
    rows
      .map(
        (r) =>
          "<tr><td>" +
          dat(r.Data.Date) +
          "</td><td>" +
          text(r) +
          '<small class="mobile-kind">' +
          esc(types[r.Kind] || r.Kind) +
          "</small>" +
          "</td><td>" +
          esc(types[r.Kind] || r.Kind) +
          '</td><td class="num">' +
          flowAmount(r) +
          (opens ? icon("ChevronRight") : "") +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
// The same on a phone: whom each was with, or what it was, and a tap opens it.
function bookingLines(rows, all) {
  if (!rows.length) return '<p class="empty">No transactions recorded yet.</p>';
  const partner = partnerNames(all);
  const line = (r) => {
    const whom = partner(r);
    return (
      '<li><button type="button" class="booking-line" data-show-booking="' + esc(r.ID) + '" aria-haspopup="dialog"><span><strong>' + described(r) + "</strong><strong>" +
      esc(flowAmount(r)) + "</strong><small>" + dat(r.Data.Date) + " · " + (whom ? own(whom) : esc(types[r.Kind] || r.Kind)) + "</small></span>" + icon("ChevronRight") + "</button></li>"
    );
  };
  return '<ul class="booking-lines">' + rows.map(line).join("") + "</ul>";
}
const journalTypes = new Set(
  [...groups.Journal, "donation", "payment"].filter(
    (k) => !["attachment", "paper"].includes(k),
  ),
);
export const bookings = (rows) =>
  rows
    .filter((r) => journalTypes.has(r.Kind))
    .sort((a, b) => (b.Data.Date || "").localeCompare(a.Data.Date || ""));
// Incoming invoices still to pay, the earliest due first, each with the way
// to its payment; one past its due date says so.
function billsPanel(rows, day) {
  const bills = openBills(rows);
  if (!bills.length) return "";
  const contact = (id) => rows.find((r) => r.Kind === "contact" && r.ID === id)?.Data.Label || "";
  return (
    '<section id="bills" class="overdue" aria-labelledby="bills-title"><div class="panel-head"><h2 id="bills-title">Incoming invoices to pay</h2></div><ul class="overdue-list">' +
    bills
      .map(({ bill, open }) => {
        const due = bill.Data.Fields?.due || "";
        return (
          '<li><span class="overdue-who">' + esc(verbatim(contact(bill.Data.Contact) || bill.Data.Label || "")) + '</span><span class="overdue-what">' +
          esc([bill.Data.Label, due ? "Due " + dat(due) : "No due date"].join(" · ")) +
          (due && due < day ? ' <span class="st warn">Overdue</span>' : "") +
          "</span><strong>" + esc(eur(open)) + '</strong><button type="button" class="secondary" data-pay-bill="' + esc(bill.ID) + '" aria-haspopup="dialog"' +
          // Each Pay names its invoice and what is open, for a list of buttons read out.
          ' aria-label="' + esc("Pay · " + verbatim([contact(bill.Data.Contact), bill.Data.Label].filter(Boolean).join(" · ")) + " · " + eur(open)) + '">Pay</button></li>'
        );
      })
      .join("") +
    "</ul></section>"
  );
}
// Sponsorships whose money comes by bank transfer, still open: each waits
// here until its arrival is confirmed with a payment, the earliest due first;
// one past its due date says so.
function transfersPanel(rows, day) {
  const claims = expectedTransfers(rows);
  if (!claims.length) return "";
  const contact = (id) => rows.find((r) => r.Kind === "contact" && r.ID === id)?.Data.Label || "";
  return (
    '<section id="transfers" class="overdue" aria-labelledby="transfers-title"><div class="panel-head"><h2 id="transfers-title">Expected bank transfers</h2></div><ul class="overdue-list transfer-list">' +
    claims
      .map((c) => {
        const due = c.claim.Data.Fields?.due || "";
        const who = verbatim([contact(c.claim.Data.Contact), c.claim.Data.Label].filter(Boolean).join(" · "));
        return (
          '<li><span class="overdue-who">' + esc(verbatim(contact(c.claim.Data.Contact) || c.claim.Data.Label || "")) + '</span><span class="overdue-what">' +
          esc([c.claim.Data.Label, due ? "Due " + dat(due) : "No due date", ...(c.paid ? ["Received " + eur(c.paid)] : [])].join(" · ")) +
          (due && due < day ? ' <span class="st warn">Overdue</span>' : "") +
          "</span><strong>" + esc(eur(c.outstanding)) + '</strong><button type="button" class="secondary" data-pay-claim="' + esc(c.claim.ID) +
          '" data-transfer="true" aria-haspopup="dialog" aria-label="' + esc("Confirm transfer received · " + who + " · " + eur(c.outstanding)) + '">Confirm transfer received</button></li>'
        );
      })
      .join("") +
    "</ul></section>"
  );
}
// Sponsorship invoices past their due day and still open, each with the way to
// its payment reminder.
function overduePanel(rows, day) {
  const claims = overdueClaims(rows, day);
  if (!claims.length) return "";
  const contact = (id) => rows.find((r) => r.Kind === "contact" && r.ID === id)?.Data.Label || "";
  return (
    '<section id="overdue" class="overdue" aria-labelledby="overdue-title"><div class="panel-head"><h2 id="overdue-title">Overdue sponsorship invoices</h2></div>' +
    '<ul class="overdue-list">' +
    claims
      .map(
        (c) =>
          '<li><span class="overdue-who">' +
          esc(verbatim(contact(c.claim.Data.Contact) || c.claim.Data.Label || "")) +
          '</span><span class="overdue-what">' +
          esc(["Invoice No. " + c.invoice.number, dat(c.invoice.date),
            // A due day nobody agreed on is none to name.
            c.claim.Data.Fields?.due ? "Due " + dat(c.due) : "Open for more than " + paymentDays + " days", ...(c.reminder ? ["Reminded " + dat(c.reminder.date)] : []),
            ...(c.agrees ? [] : [c.invoiced === null ? "The invoice names no amount" : "Amount changed since the invoice"])].join(" · ")) +
          "</span><strong>" +
          esc(eur(c.outstanding)) +
          // A changed claim gets its invoice corrected first.
          '</strong><button type="button" class="secondary" data-page="Dokumente" data-doc="' + (c.agrees ? "reminder" : "invoice") + '" data-sponsorship="' +
          esc(c.claim.ID) +
          '">' + (c.agrees ? "Payment reminder" : "Correct invoice") + "</button></li>",
      )
      .join("") +
    "</ul></section>"
  );
}
// Income and expenses per month of the cashbook, and each event's result as
// the event list shows it. The bars are drawn without text, so the interface
// language reaches every label; a table that only screen readers read carries
// the monthly figures, and the event figures stand beside their bars.
const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (month) =>
  month ? "<span>" + monthNames[Number(month.slice(5, 7)) - 1] + "</span>" : "<span>Undated</span>";
/**
 * Each event's result as a bar either side of zero, as the event list counts
 * it. Events without bookings are left out.
 * @param {Array<any>} events the fiscal year's events with their figures
 */
export function trendEvents(events) {
  const results = events
    .filter((e) => !e.General && e.ReceiptsCents != null && (e.ReceiptsCents || e.PaidCents || e.OutstandingCents))
    .sort((a, b) => (a.Starts || "").localeCompare(b.Starts || "") || a.Name.localeCompare(b.Name))
    .map((e) => ({ e, result: e.ReceiptsCents - e.PaidCents - (e.OutstandingCents ?? 0) }));
  const widest = Math.max(1, ...results.map((r) => Math.abs(r.result)));
  // The zero line sits in the middle only where results fall on both sides:
  // with none below zero it is the left edge, with none above the right one,
  // so the bars use the whole width.
  const losses = results.some((r) => r.result < 0), gains = results.some((r) => r.result > 0);
  const zero = losses && gains ? 100 : losses ? 200 : 0, room = losses && gains ? 100 : 200;
  const result = ({ e, result }) => {
    const width = Math.round((Math.abs(result) / widest) * room);
    return (
      '<li><span class="trend-name">' + esc(verbatim(e.Name)) + "</span>" +
      '<svg viewBox="0 0 200 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
      '<rect class="trend-axis" x="' + Math.min(199, Math.max(0, zero - 0.5)) + '" y="0" width="1" height="10"></rect>' +
      '<rect class="' + (result < 0 ? "trend-out" : "trend-in") + '" x="' + (result < 0 ? zero - width : zero) + '" y="1" width="' + width + '" height="8"></rect>' +
      "</svg><strong" + (result < 0 ? ' class="negative"' : "") + ">" + esc(eur(result)) + "</strong></li>"
    );
  };
  return results.length
    ? '<h3 id="trend-events">Event results</h3><ul class="trend-events" aria-labelledby="trend-events">' + results.map(result).join("") + "</ul>"
    : "";
}
// A chart of more months than this, as for a fiscal year entered with a
// wrong end, is not drawn: no screen shows its bars, and the tiles still
// give its totals. The range is measured before any month is counted.
const trendMonths = 240;
// Event results without a monthly chart, as for a cashbook without bookings
// of its own. The section stays, hidden while it lists no event, so that the
// results loaded after it have their place.
function eventsAlone(events) {
  if (!events) return "";
  const list = trendEvents(events);
  return '<section class="trend trend-alone" aria-labelledby="trend-events"' + (list ? "" : " hidden") + '><div class="trend-results">' + list + "</div></section>";
}
// A panel a phone shows folded, as its title alone until that is tapped.
// folds: the IDs of those opened there, null on a wider screen. hint: what
// the title alone says of the content.
export const foldable = (id, title, inner, folds, { cl = "", hint = "" } = {}) =>
  folds
    ? '<details id="' + id + '" class="fold ' + cl + '"' + (folds.has(id) ? " open" : "") + ' aria-labelledby="' + id + '-title"><summary><h2 id="' + id + '-title">' + title + "</h2>" + (hint ? " <small>" + hint + "</small>" : "") + "</summary>" + inner + "</details>"
    : '<section id="' + id + '"' + (cl ? ' class="' + cl + '"' : "") + ' aria-labelledby="' + id + '-title"><div class="panel-head"><h2 id="' + id + '-title">' + title + "</h2></div>" + inner + "</section>";
// The year's plan beside the actual figures, filled in once the server has answered.
const budgetSlot = '<section id="budget" hidden></section>';
// Without events, as for a reporting period, the panel has no event results.
function trendPanel(rows, from, to, events, folds) {
  const months = monthCount(from, to) > trendMonths ? [] : monthlySummary(rows, from, to);
  if (months.length > trendMonths || !months.some((m) => m.count)) return eventsAlone(events);
  // Refunds can leave a month's income below zero: its bar then hangs below
  // a zero line, which is drawn only when a month needs it.
  // Reduced, not spread: a range of many years has more months than a call takes arguments.
  const values = months.flatMap((m) => [m.receipts, m.paid]);
  const top = values.reduce((most, v) => Math.max(most, v), 0), low = values.reduce((most, v) => Math.max(most, -v), 0);
  const span = Math.max(1, top + low), zero = Math.round((top / span) * 100);
  const bar = (value, x, kind) => {
    const height = Math.round((Math.abs(value) / span) * 100);
    return '<rect class="' + kind + '" x="' + x + '" y="' + (value < 0 ? zero : zero - height) + '" width="8" height="' + height + '"></rect>';
  };
  const axis = low ? '<rect class="trend-axis" x="0" y="' + (zero - 0.5) + '" width="20" height="1"></rect>' : "";
  // One month's figures stand in a line under the bars: income, expenses,
  // their difference, the bookings counted and the difference since the
  // chart's first month. It shows the current month once it has bookings,
  // else the last one with bookings, and the month under the pointer or
  // tapped last.
  const now = new Date(), current = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  let shown = months.findIndex((m) => m.month === current && m.count);
  if (shown < 0) shown = months.findLastIndex((m) => m.count);
  // A month with bookings leads to them: the cashbook opens on its days, cut
  // to the range the chart covers. The line under the bars is not read out,
  // so its button is left out of the tab order; the table carries the same.
  const bookingsOf = (m, inside, attrs = "") => {
    if (!m.month || !m.count) return "";
    const last = new Date(Date.UTC(Number(m.month.slice(0, 4)), Number(m.month.slice(5, 7)), 0)).getUTCDate();
    let start = m.month + "-01", end = m.month + "-" + String(last).padStart(2, "0");
    if (from > start && from <= end) start = from;
    if (to < end && to >= start) end = to;
    return (
      '<button type="button" class="text-button"' + attrs + ' data-page="Journal" data-filters="' +
      esc(JSON.stringify({ from: start, until: end })) + '">' + inside + "</button>"
    );
  };
  let sofar = 0;
  const detail = (m, i) => {
    sofar += m.receipts - m.paid;
    const row = (label, cents, sign = false) =>
      "<div><dt>" + label + "</dt><dd" + (sign && cents < 0 ? ' class="negative"' : "") + ">" + esc(eur(cents)) + "</dd></div>";
    return (
      '<div class="trend-detail" data-month="' + i + '"' + (i === shown ? "" : " hidden") + "><strong>" + monthName(m.month) +
      (m.month ? " " + m.month.slice(0, 4) : "") + "</strong><dl>" +
      row("Income", m.receipts) + row("Expenses", m.paid) + row("Net", m.receipts - m.paid, true) +
      "<div><dt>Bookings</dt><dd>" + m.count + "</dd></div>" + row("Net so far", sofar, true) + "</dl>" +
      bookingsOf(m, "Show bookings", ' tabindex="-1"') + "</div>"
    );
  };
  return foldable("trend", "Income and expenses per month",
    '<ul class="trend-legend" aria-hidden="true"><li class="trend-in">Income</li><li class="trend-out">Expenses</li></ul>' +
    '<ol class="trend-months" aria-hidden="true" data-pinned="' + shown + '">' +
    months
      .map(
        (m, i) =>
          '<li data-month="' + i + '"' + (i === shown ? ' class="selected"' : "") + '><svg viewBox="0 0 20 100" preserveAspectRatio="none" focusable="false">' +
          bar(m.receipts, 1, "trend-in") +
          bar(m.paid, 11, "trend-out") +
          axis +
          "</svg>" + monthName(m.month) + "</li>",
      )
      .join("") +
    "</ol>" +
    '<div class="trend-details" aria-hidden="true">' + months.map(detail).join("") + "</div>" +
    // The same figures as a table, for the keyboard and screen readers.
    '<details class="trend-table"><summary>Figures per month</summary><div class="trend-table-scroll" tabindex="0" role="region" aria-label="Figures per month"><table><caption class="visually-hidden">Income and expenses per month</caption><thead><tr><th scope="col">Month</th><th scope="col" class="num">Income</th><th scope="col" class="num">Expenses</th><th scope="col" class="num">Net</th><th scope="col" class="num">Bookings</th><th scope="col" class="num">Net so far</th></tr></thead><tbody>' +
    (() => {
      let total = 0;
      return months
        .map((m) => {
          total += m.receipts - m.paid;
          const name = monthName(m.month) + (m.month ? " " + m.month.slice(0, 4) : "");
          return '<tr><th scope="row">' + (bookingsOf(m, name + ' <span class="visually-hidden">Show bookings</span>') || name) + '</th><td class="num">' +
            esc(eur(m.receipts)) + '</td><td class="num">' + esc(eur(m.paid)) + '</td><td class="num">' + esc(eur(m.receipts - m.paid)) +
            '</td><td class="num">' + m.count + '</td><td class="num">' + esc(eur(total)) + "</td></tr>";
        })
        .join("");
    })() +
    "</tbody></table></div></details>" +
    (events ? '<div class="trend-results">' + trendEvents(events) + "</div>" : ""),
    folds, { cl: "trend" });
}
const head = (t, action = "") =>
  '<div class="panel-head"><h2>' + t + "</h2>" + action + "</div>";
export { head as panelHeading };
export const balanceLine = (i, t, v) =>
  '<div class="balance-row">' +
  icon(i) +
  "<span>" +
  esc(t) +
  "</span><strong>" +
  esc(v) +
  "</strong></div>";
export function moduleList(page, all) {
  if (page === "Geldtaschen") return walletTable(all);
  const items = all.filter(
    (r) => recordKinds(page).includes(r.Kind) && !r.Data.Retired,
  );
  const formats = {
    Kontakte: [
      ["Person or company", "Address"],
      (r) => [verbatim(r.Data.Label), verbatim(r.Data.Address) || "Pending"],
    ],
    Preise: [
      ["Item", "Category", "Unit", "Price", "Approval"],
      (r) => [
        verbatim(r.Data.Label),
        // Price lists allow free categories next to the two the application names.
        r.Data.Category === "Getränk" || r.Data.Category === "Essen"
          ? financialLabel(r.Data.Category)
          : verbatim(r.Data.Category) || "—",
        verbatim(r.Data.Unit) || "—",
        eur(r.Data.Amount),
        financialLabel(r.Data.Status || "Entwurf"),
      ],
    ],
    Perioden: [
      ["Description", "From", "To"],
      (r) => [verbatim(r.Data.Label), dat(r.Data.Date), dat(r.Data.To)],
    ],
    Sponsoring: [
      ["Receivable", "Pledged or invoiced", "Paid", "Outstanding"],
      (r) => {
        const paid = all
          .filter((p) => p.Kind === "payment" && p.Data.Reference === r.ID)
          .reduce((n, p) => n + p.Data.Amount, 0);
        return [
          verbatim(r.Data.Label),
          eur(r.Data.Amount),
          eur(paid),
          eur(r.Data.Amount - paid),
        ];
      },
    ],
  };
  if (!formats[page]) return ledger(items);
  const [headers, values] = formats[page],
    show = items.filter((r) =>
      page === "Perioden"
        ? r.Kind === "period"
        : page === "Sponsoring"
          ? r.Kind === "sponsorship"
          : true,
    );
  if (!show.length)
    return '<p class="empty">No entries in this workspace yet.</p>';
  return (
    '<div class="list"><table><thead><tr>' +
    headers.map((h) => "<th>" + h + "</th>").join("") +
    "</tr></thead><tbody>" +
    show
      .map(
        (r) =>
          "<tr>" +
          values(r)
            .map((v) => "<td>" + esc(v) + "</td>")
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
// An event's wallets by name, those of a bar together, as its wallet table
// lists them.
export function walletsByBar(rows) {
  const groups = new Map();
  for (const w of rows.filter((r) => r.Kind === "wallet").sort((a, b) => byName(a.Data.Label, b.Data.Label))) {
    const bar = w.Data.Bar || "";
    if (!groups.has(bar)) groups.set(bar, []);
    groups.get(bar).push(w);
  }
  return groups;
}
// The wallets whose closing count is missing, in the order of the table. Where
// all wallets are counted together, none is counted on its own.
export function uncountedWallets(rows) {
  if (poolCount(rows, "Anfang") || poolCount(rows, "Ende")) return [];
  const closed = new Set(rows.filter((r) => r.Kind === "count" && r.Data.Phase === "Ende").map((r) => r.Data.Wallet));
  return [...walletsByBar(rows).values()].flat().filter((w) => !closed.has(w.ID));
}
// countable: a pending closing count opens its form.
export function walletTable(rows, actions = "", countable = false) {
  const groupsByBar = walletsByBar(rows), wallets = [...groupsByBar.values()].flat();
  const uncounted = uncountedWallets(rows);
  const countButton = (w, text, about) =>
    countable
      ? '<button type="button" class="text-button" aria-haspopup="dialog" data-wallet-action="count:Ende" data-count-wallet="' + esc(w.ID) +
        '" aria-label="' + esc(about + verbatim(w.Data.Label)) + '">' + text + "</button>"
      : text;
  const allStart = poolCount(rows, "Anfang"),
    allEnd = poolCount(rows, "Ende");
  const rowsByWallet = new Map(wallets.map((wallet) => [wallet.ID, []]));
  for (const row of rows) {
    const { Wallet, Account, To } = row.Data;
    for (const id of new Set([Wallet, Account, To])) {
      if (row.ID !== "settlement:" + id) rowsByWallet.get(id)?.push(row);
    }
  }
  const individualRevenue = new Map(allStart || allEnd ? [] :
    wallets.map((wallet) => [wallet.ID, counted(rowsByWallet.get(wallet.ID), wallet.ID)]));
  const combinedRevenue = allStart || allEnd ? pooledRevenue(rows) : null;
  // A value that is not known yet must not read like an amount.
  const open = (text) => '<span class="unknown">' + text + "</span>";
  // The heading is markup: interface wording, or a name marked as the user's.
  function subtotal(heading, group, overall = false, level = "") {
    function balance(phase) {
      const status = (r) =>
        phase === "Ende" && r.Data.Status ? " · " + esc(financialLabel(r.Data.Status)) : "";
      const pooled = phase === "Anfang" ? allStart : allEnd;
      if (pooled)
        return overall
          ? eur(pooled.Data.Amount) + status(pooled)
          : open("Combined count only");
      const counts = group.map((w) =>
        rowsByWallet.get(w.ID).find(
          (r) =>
            r.Kind === "count" &&
            r.Data.Wallet === w.ID &&
            r.Data.Phase === phase,
        ),
      );
      if (!counts.length || !counts.every(Boolean))
        return phase === "Ende" && !overall && !level && uncounted.includes(group[0])
          ? countButton(group[0], open("Pending"), "Pending · Count closing balance · ")
          : open("Pending");
      return (
        eur(counts.reduce((sum, r) => sum + r.Data.Amount, 0)) +
        (counts.length === 1 ? status(counts[0]) : "")
      );
    }
    let custody = null;
    const groupIDs = new Set(group.map(w => w.ID));
    if (allEnd && overall) {
      custody = cashAfterCount(rows, allEnd.Data, groupIDs);
    } else if (!allEnd && group.length) {
      custody = {held:0, returned:0};
      for (const w of group) {
        const list = rowsByWallet.get(w.ID);
        const closing = list.find(r=>r.Kind==="count" && r.Data.Phase==="Ende");
        const item = cashAfterCount(list, closing?.Data, new Set([w.ID]), groupIDs);
        if (!item) { custody=null; break; }
        custody.held += item.held;
        custody.returned += item.returned;
      }
    }
    const unknown = open(allEnd && !overall ? "Combined count only" : "Pending");
    let revenue = open("Pending");
    if (allEnd || allStart) {
      if (!overall) revenue = open("Combined count only");
      else revenue = eur(combinedRevenue);
    } else {
      const values = group.map((w) => individualRevenue.get(w.ID));
      if (values.length && values.every((n) => n != null))
        revenue = eur(values.reduce((a, b) => a + b, 0));
    }
    return (
      '<tr><th scope="row">' +
      heading +
      '</th><td class="num' +
      (level ? " " + level : "") +
      '" data-label="Opening balance">' +
      balance("Anfang") +
      '</td><td class="num" data-label="Closing count">' +
      balance("Ende") +
      '</td><td class="num" data-label="Returned since count">' + (custody ? eur(custody.returned) : unknown) +
      '</td><td class="num" data-label="Still held">' + (custody ? eur(custody.held) : unknown) +
      '</td><td class="num" data-label="Cash takings">' +
      revenue +
      "</td></tr>"
    );
  }
  // While a settlement is in progress, name the wallets whose closing count is still missing.
  const pendingNote =
    uncounted.length && uncounted.length < wallets.length
      ? '<p class="note warn">' +
        icon("TriangleAlert") +
        "<span><strong>Closing count pending for " +
        uncounted.length +
        " of " +
        wallets.length +
        " wallets:</strong> " +
        uncounted.map((w) => countButton(w, own(w.Data.Label), "Count closing balance · ")).join(", ") +
        ". <span>Cash takings stay open until every closing count is recorded.</span></span></p>"
      : "";
  return (
    "<section>" +
    head("Wallets") +
    (wallets.length || allStart || allEnd
      ? pendingNote +
        // The table scrolls sideways on a phone, so the keyboard can reach and scroll it too.
        '<div class="list wallet-table" tabindex="0" role="region" aria-label="Wallets, scrollable sideways"><table><thead><tr><th scope="col">Area</th><th scope="col" class="num">Opening balance</th><th scope="col" class="num">Closing count</th><th scope="col" class="num">Returned since count</th><th scope="col" class="num">Still held</th><th scope="col" class="num">Cash takings</th></tr></thead><tbody>' +
        subtotal("All wallets", wallets, true, "total-row") +
        [...groupsByBar]
          .map(
            ([bar, group]) =>
              (bar
                ? subtotal(
                    "Bar · " +
                      own(
                        rows.find((r) => r.Kind === "bar" && r.ID === bar)?.Data
                          .Label || bar,
                      ),
                    group,
                    false,
                    "group-row",
                  )
                : "") + group.map((w) => subtotal(own(w.Data.Label), [w])).join(""),
          )
          .join("") +
        "</tbody></table></div>"
      : '<p class="empty">No wallets recorded yet.</p>') +
    actions +
    "</section>"
  );
}
// One opening balance per account (or one in total) makes the book balance usable.
// A later one repeats the book balance of its day; one that differs is a second.
// An event without one starts at zero: its change money is counted in the
// wallets and is never revenue.
export function openingState(e, rows, whole = true) {
  const openings = (list) => list.filter((r) => r.Kind === "opening"), account = (r) => (e.Accounts ? r.Data.Account || "" : "total");
  const opening = openings(standingBalances(rows, e.Accounts)), opened = opening.map(account);
  // The accounts with two that contradict each other.
  const contradicting = new Set([...opened.filter((id, i) => opened.indexOf(id) < i), ...openings(differingBalances(rows, e.Accounts)).map(account)]);
  const duplicate = contradicting.size > 0;
  const zero = whole && !e.General && !opening.length;
  return {
    opening,
    contradicting,
    duplicate,
    zero,
    start: zero
      ? 0
      : opening.length && !duplicate
        ? opening.reduce((n, r) => n + r.Data.Amount, 0)
        : null,
  };
}
// What the overview says about the opening balance.
function openingNote(duplicate, zero, recorded, canAdd, book) {
  if (duplicate) return "Multiple opening balances · Check the period";
  if (zero) return "Starts at € 0.00 · change money is not revenue";
  if (!recorded) return canAdd
    ? '<button type="button" class="opening-action" data-act="focusEntry" aria-haspopup="dialog">Opening balance missing</button>'
    : "Opening balance missing";
  return book == null ? "Check account assignments" : "";
}
// The change money the wallets were counted with at the start, if any.
export function changeMoney(rows) {
  const pool = poolCount(rows, "Anfang");
  if (pool) return pool.Data.Amount ?? null;
  const counts = rows.filter((r) => r.Kind === "count" && r.Data.Phase === "Anfang" && r.Data.Wallet && r.Data.Amount != null);
  return counts.length ? counts.reduce((n, r) => n + r.Data.Amount, 0) : null;
}
const figure = (value) =>
  value == null ? '<span class="unknown">Pending</span>' : esc(eur(value));
// What the book balance is made of, independent of any filter.
function bookFigures(e, rows) {
  const report = closure(rows, e.Accounts, false, rows, undefined, !e.General)["report.closing"], { opening, duplicate, zero, start } = openingState(e, rows);
  return { money: summary(rows), opening, duplicate, zero, start, book: duplicate ? null : report.book_balance_cents, accounts: start == null ? [] : report.account_lines || [] };
}
// The same figures as the overview: in the dialog that the cashbook's balance
// opens, and on its printed page.
export function balanceFigures(e, rows) {
  const { money, start, book, accounts } = bookFigures(e, rows);
  const cell = (title, value, cl = "") =>
    "<div" + (cl ? ' class="' + cl + '"' : "") + "><dt>" + title + "</dt><dd>" + figure(value) + "</dd></div>";
  const lines = accounts
    .map(
      (account) =>
        "<li><span>" +
        (account.account_id ? own(account.label) : esc(account.label)) +
        "</span><strong>" +
        (account.theoretical_cents == null
          ? '<span class="unknown">Account not assigned</span>'
          : esc(eur(account.theoretical_cents))) +
        "</strong></li>",
    )
    .join("");
  return (
    '<dl class="figures">' +
    cell("Opening balance", start) +
    cell("Income", money.receipts) +
    cell("Expenses", money.paid) +
    // The result of the whole workspace, judged as in the journal totals.
    cell(
      !money.receipts && !e.Closed ? "Result so far" : money.ear < 0 ? "Shortfall" : "Net receipts",
      money.ear,
      money.ear < 0 && (money.receipts || e.Closed) ? "negative" : "",
    ) +
    cell("Book balance", book, "total") +
    "</dl>" +
    (lines ? '<ul class="account-lines" aria-label="Book balance by account">' + lines + "</ul>" : "")
  );
}
export const balanceStrip = (e, rows) =>
  '<section class="stock featured print-only" aria-label="Book balance of this workspace">' +
  '<div class="panel-head"><h2>Book balance</h2><p class="muted">Entire workspace, independent of search and filters</p></div>' + balanceFigures(e, rows) + "</section>";
// The cashbook's balance beside its title, with how it is calculated or what
// is missing for it. It opens the figures and the accounts.
export function balanceHead(e, rows) {
  const { money, opening, duplicate, zero, start, book } = bookFigures(e, rows);
  const known = book != null && start != null, deposits = known ? book - start - money.ear : 0;
  return (
    '<button type="button" class="balance-head" data-act="bookBalance" aria-haspopup="dialog"><span>Book balance</span> <strong>' + figure(book) + "</strong> " +
    '<span class="balance-made">' +
    (known
      ? "Calculated: " + sumOf(start, money.receipts, -money.paid, ...(deposits ? [deposits] : [])) + (deposits ? " in deposits" : "")
      : openingNote(duplicate, zero, opening.length, false, book)) +
    "</span>" + icon("ChevronRight") + "</button>"
  );
}
// Actions needed less often, folded under one button. A choice folds them again.
export const moreMenu = (inner) =>
  '<details class="menu"><summary class="secondary"><span>More</span>' + icon("ChevronDown") + icon("Ellipsis") + '</summary><div class="menu-items">' + inner + "</div></details>";
function eventCounts(rows, device, pending, conflicts, online) {
  const wallets = rows.filter((r) => r.Kind === "wallet");
  const counts = rows.filter((r) => r.Kind === "count");
  const phase = (name, title) => {
    const pool = poolCount(rows, name);
    if (pool)
      return balanceLine(
        "Wallet",
        title + " · all wallets combined",
        eur(pool.Data.Amount),
      );
    const selected = wallets.map((w) =>
      counts.find((r) => r.Data.Wallet === w.ID && r.Data.Phase === name),
    );
    const found = selected.filter((r) => r?.Data.Amount != null);
    return balanceLine(
      "Wallet",
      title + " · " + found.length + " from " + wallets.length + " Wallets",
      found.length
        ? eur(found.reduce((sum, r) => sum + r.Data.Amount, 0))
        : "Pending",
    );
  };
  return (
    '<section class="event-counts">' +
    head("Wallet count status") +
    phase("Anfang", "Opening count") +
    phase("Ende", "Closing count") +
    (online
      ? ""
      : balanceLine("RefreshCw", "Devices still recording", pending)) +
    (conflicts ? balanceLine("CircleAlert", "Unresolved cases", conflicts) : "") +
    '<div class="actions"><button type="button" class="secondary" data-act="' +
    (device ? "sync" : "refreshWorkplace") +
    '">' +
    icon("RefreshCw") +
    (device && !online
      ? "Synchronize now"
      : "Refresh entries") +
    "</button>" +
    route("Perioden", "Review settlement", "secondary", "ClipboardCheck") +
    "</div></section>"
  );
}
const taskBody = (ico, t, n) =>
  icon(ico) + "<span><strong>" + t + "</strong><small>" + esc(n) + "</small></span>" + icon("ChevronRight");
// A step of the overview: the page it opens, and the filters a booking list opens with.
const task = (p, ico, t, n, filters) =>
  '<button type="button" class="task" data-page="' +
  p +
  '"' +
  (filters ? ' data-filters="' + esc(JSON.stringify(filters)) + '"' : "") +
  ">" +
  taskBody(ico, t, n) +
  "</button>";
// What waits in a workspace, each with its number and sum: the overview's
// lists name every case, a step says how many there are and leads to them.
// They read the whole workspace, like those lists.
// receipts: how many wait for their booking. unsent: what is said of those
// still on this device alone.
function waitingWork(rows, day, e, online, receipts, unsent) {
  const waiting = (id, ico, t, list, cents, due) => {
    if (!list.length) return "";
    const late = due ? list.filter((item) => due(item) && due(item) < day).length : 0;
    return (
      '<a class="task" href="#' + id + '">' +
      taskBody(ico, t, [list.length + " open", eur(list.reduce((n, item) => n + cents(item), 0)), ...(late ? [late + " overdue"] : [])].join(" · ")) +
      "</a>"
    );
  };
  const receiptTask = (act, ico, t, n) => '<button type="button" class="task" data-act="' + act + '" aria-haspopup="dialog">' + taskBody(ico, t, n) + "</button>";
  let work =
    (receipts ? receiptTask("bookReceipts", "Camera", "Receipts to book", receipts === 1 ? "1 is waiting" : receipts + " are waiting") : "") +
    (unsent ? receiptTask("collectReceipts", "Smartphone", "Receipts not sent yet", unsent) : "") +
    waiting("overdue", "FileText", "Overdue sponsorship invoices", overdueClaims(rows, day), (c) => c.outstanding) +
    waiting("transfers", "Landmark", "Expected bank transfers", expectedTransfers(rows), (c) => c.outstanding, (c) => c.claim.Data.Fields?.due) +
    waiting("bills", "Files", "Incoming invoices to pay", openBills(rows), (b) => b.open, (b) => b.bill.Data.Fields?.due);
  // Expenses without a receipt or an issued original, counted as the booking
  // list counts them under the same two filters.
  const bookingPage = online && !e.General ? "Zahlungen" : "Journal";
  if (e.Closed || !recordKinds(bookingPage, online).includes("expense")) return work;
  const bare = { kind: "expense", document: "missing" }, documented = documentedBookings(rows);
  const missing = rows.filter((r) => journalMatches(r, bare, documented));
  if (missing.length)
    work += task(
      bookingPage,
      "Paperclip",
      "Expenses without a document",
      (missing.length === 1 ? "1 booking" : missing.length + " bookings") + " · " + eur(missing.reduce((n, r) => n + (r.Data.Amount ?? 0), 0)),
      bare,
    );
  return work;
}
// The note of the overview's Events step, which the page fills in again when
// it has asked for the current events.
export const eventsStepNote = '.task[data-page="Veranstaltungsliste"] small';
// The events of the fiscal year still open, by name while they are few.
export function openEventsNote(events) {
  if (!events.some((item) => !item.General)) return "Open events in this fiscal year";
  const open = events.filter((item) => !item.General && !item.Closed);
  if (!open.length) return "All events closed";
  return [open.length + " open", ...(open.length > 3 ? [] : open.map((item) => verbatim(item.Name)))].join(" · ");
}
// Its place under the figures: as of now, so beside the year's balance and no
// reporting period's.
const openEventsSlot = (events) => {
  const shown = openEventsMoney(events);
  return '<section id="open-events" class="open-events" aria-labelledby="open-events-title"' + (shown ? "" : " hidden") + ">" + shown + "</section>";
};
// The money of events still open, which the cashbook does not hold yet: each
// event's own bookings and its counted takings, as the server states them.
const holding = (events) => events.filter((item) => !item.General && !item.Closed && item.WaitingCents);
export const heldByEvents = (events) => holding(events).reduce((n, item) => n + item.WaitingCents, 0);
export function openEventsMoney(events) {
  const open = holding(events);
  if (!open.length) return "";
  // On a narrow screen an event moves to the next line with its amount, which
  // could be taken for its neighbour's otherwise.
  const part = (item) => '<span class="held"><button type="button" class="text-button" data-space="' + esc(item.ID) + '">' + named(item) + "</button>" +
    (open.length > 1 ? " " + esc(eur(item.WaitingCents)) : "") + " ·</span> ";
  return (
    '<div><h2 id="open-events-title">Still in open events</h2><p>' +
    open.map(part).join("") +
    "<span>not handed over to the cashbook yet, not part of the book balance</span></p></div><strong>" +
    esc(eur(heldByEvents(events))) + "</strong>"
  );
}
// The reporting periods an overview can be narrowed to.
const periodPicker = (periods, chosen) => !periods.length ? "" :
  '<label class="period-picker">Reporting period<select name="overview-period"><option value="">Entire workspace</option>' +
  periods.map((r) => '<option translate="no" value="' + esc(r.ID) + '" ' + (r.ID === chosen ? "selected" : "") + ">" +
    esc(r.Data.Label) + " · " + dat(r.Data.Date) + " – " + dat(r.Data.To) + "</option>").join("") + "</select></label>";
// What waits to be done, each with the way to it. first: a cashbook without an
// opening balance is still being set up: the steps of the setup come first, in
// the order they build on each other. work: what the bookings left open.
function nextSteps(e, { first, work, role, pending, conflicts, device, online, canAddOpening, events }) {
  return (
    "<section>" +
    head("Next steps") +
    (first
      ? (role === "Admin" ? task("Verwaltung", "Settings2", "Organization profile", "Name, address and bank details for documents") : "") +
        task("Feuerwehrkonten", "Landmark", "Treasury accounts", "Accounts with their opening balances") +
        (canAddOpening
          ? '<button type="button" class="task" data-act="focusEntry" aria-haspopup="dialog">' + icon("BookOpen") +
            "<span><strong>Opening balance</strong><small>" + esc("Total of the cashbook at the start of the year") +
            "</small></span>" + icon("ChevronRight") + "</button>"
          : "") +
        task("Kontakte", "ContactRound", "Contacts", "Sponsors and donors for invoices and receipts")
      : "") +
    work +
    task(
      "Perioden",
      "ClipboardCheck",
      "Review settlement",
      e.Closed
        ? "Closed"
        : online
          ? "Review balances and settlement"
          : pending === 1
            ? "One device has not finished recording"
            : pending + " Devices still recording",
    ) +
    (online
      ? task(
          "Veranstaltungsliste",
          "CalendarDays",
          "Events",
          openEventsNote(events),
        )
      : task(
          device ? "Gerät & Sync" : e.Closed ? "Perioden" : "Einrichtung",
          conflicts ? "CircleAlert" : "Laptop",
          conflicts
            ? "Review cases"
            : device
              ? "Device sync"
              : e.Closed
                ? "View closing statement"
                : role === "Read"
                  ? "Set up read-only profile"
                  : "Set up offline recording",
          conflicts
            ? conflicts + " open conflicts"
            : device
              ? "Sync locally saved transactions"
              : role === "Read"
                ? "For viewing assigned workspaces"
                : "For recording transactions and issuing receipts on this device",
        )) +
    "</section>"
  );
}
// Amounts as a sum is written out: 8.420,00 + 21,00 − 5,00.
const sumOf = (...amounts) =>
  amounts.map((n, i) => (n < 0 ? (i ? " − " : "−") : i ? " + " : "") + eur(Math.abs(n)).replace(/[^\d.,]/g, "")).join("");
export function overview(
  e,
  rows,
  pending,
  conflicts,
  device,
  eventMode = false,
  role = "Admin",
  periodID = "",
  online = false,
  canAddOpening = false,
  // lead: panels that matter most for this workspace, drawn below the
  // figures. sheet: an event settled outside BONFIRE, whose one result is its
  // settlement sheet's: no balance, wallets or open tasks apply to it.
  // address: the address of each section tab, as for the navigation.
  // events: the fiscal year's workspaces with the figures of the event list,
  // for the general cashbook's chart. remindDay: for someone who may issue
  // originals, the day open invoices are judged overdue by. checks: the
  // accounts as last checked, in place of the opening balance. folds: on a
  // phone the general cashbook's overview is short: small figures, the last
  // bookings in two lines, and the charts folded except those named here.
  // receipts: how many wait for their booking. unsent: what is said of those
  // still on this device alone. due: the place of a report that is due, right
  // below the figures.
  { lead = "", due = "", sheet = false, address = noAddress, events = [], remindDay = "", checks = "", folds = null, receipts = 0, unsent = "" } = {},
) {
  const periods = rows.filter((r) => r.Kind === "period" && r.Data.To);
  const period = periods.find((r) => r.ID === periodID);
  // Whether an invoice is still open depends on every payment, also those
  // after the reporting period: the overdue list reads the whole workspace.
  const workspaceRows = rows;
  if (period)
    rows = rows.filter(
      (r) =>
        (["account", "wallet", "bar"].includes(r.Kind) && (!r.Data.Date || r.Data.Date <= period.Data.To)) ||
        (r.Data.Date >= period.Data.Date && r.Data.Date <= period.Data.To),
    );
  const scope = periodPicker(periods, periodID);
  // Takings an event handed over to the cashbook stay its income, as in the event list.
  const money = eventMode || !e.General ? eventStatementSummary(rows) : summary(rows), handed = e.General ? 0 : sum(rows, ["wallet-link"]);
  const result = eventMode ? money.result : money.ear;
  // A reporting period starts at zero only where nothing lies before it, as the period close decides.
  const reconciliation = closure(rows, e.Accounts, false, rows, undefined, zeroStart(e.General, workspaceRows, period?.Data.Date, e.Accounts))["report.closing"];
  const { opening, duplicate: duplicateOpening, start, zero } = openingState(e, rows, zeroStart(e.General, workspaceRows, period?.Data.Date, e.Accounts));
  const float = eventMode || !e.General ? changeMoney(rows) : null;
  const openingText = openingNote(duplicateOpening, zero, opening.length, canAddOpening, reconciliation.book_balance_cents);
  const setupAction =
    role === "Read" ? "Prepare read-only profile" : "Prepare recording";
  const balance = eur(duplicateOpening ? null : reconciliation.book_balance_cents);
  const accounts = (start == null ? [] : reconciliation.account_lines || [])
    .map((account) =>
      balanceLine(
        "Wallet",
        // An assigned account carries the name the user gave it.
        account.account_id ? verbatim(account.label) : account.label,
        account.theoretical_cents == null
          ? "Account not assigned"
          : eur(account.theoretical_cents),
      ),
    )
    .join("");
  // A cashbook's figure leads to the entries it counts, or says what it is made
  // of and leads to all of them; a reporting period brings its days.
  const cashbook = !eventMode && e.General, linked = online && cashbook, days = period ? { from: period.Data.Date, until: period.Data.To } : {};
  const toList = (text, filters = {}) =>
    '<button type="button" class="text-button kpi-link" data-page="Journal" data-filters="' + esc(JSON.stringify({ ...filters, ...days })) + '"><span>' + text + "</span>" + icon("ChevronRight") + "</button>";
  const entriesOf = (flow) => {
    const n = linked ? rows.filter((r) => flowKinds[flow].includes(r.Kind)).length : 0;
    return n ? toList(n === 1 ? "Show 1 booking" : "Show " + n + " bookings", { flow }) : "";
  };
  const made = (book) => {
    if (!linked || book == null || start == null || duplicateOpening) return "";
    // What is neither in the opening balance nor in the result is deposits held.
    const deposits = book - start - result;
    return toList("Calculated: " + sumOf(start, result, ...(deposits ? [deposits] : [])) + (deposits ? " in deposits" : ""));
  };
  // On a phone the figure itself leads there, and only what is amiss is said.
  const short = (t, v, cl, flow) => {
    const filters = { ...(flow && { flow }), ...days };
    return '<button type="button" class="kpi ' + cl + '" data-page="Journal" data-filters="' + esc(JSON.stringify(filters)) + '"><span>' + t + icon("ChevronRight") + "</span><strong>" + esc(v) + "</strong></button>";
  };
  const kpi = (t, v, n, cl, link = "") =>
    '<div class="kpi ' +
    cl +
    '"><span>' +
    t +
    "</span><strong>" +
    esc(v) +
    "</strong>" +
    (n ? "<small>" + n + "</small>" : "") +
    link +
    "</div>";
  const work = remindDay && !sheet ? waitingWork(workspaceRows, remindDay, e, online, receipts, unsent) : "";
  // A result is judged once income is booked or the workspace is closed:
  // costs before the first takings are no shortfall yet.
  const resultTitle = eventMode ? "Event result" : !money.receipts && !e.Closed ? "Result so far" : result < 0 ? "Shortfall" : "Net receipts";
  const resultClass = result < 0 && (money.receipts || e.Closed) ? "negative" : "result";
  const title =
    "<div><h1>" +
    (eventMode ? named(e) : "Financial overview") +
    "</h1><p>" +
    (eventMode ? "Event settlement" : named(e)) +
    " · " +
    dat(e.Starts) +
    " – " +
    dat(e.Ends) +
    "</p></div>";
  const heldInEvents = linked && !period ? openEventsSlot(events) : "";
  const waiting = remindDay && !sheet ? overduePanel(workspaceRows, remindDay) + transfersPanel(workspaceRows, remindDay) + billsPanel(workspaceRows, remindDay) : "";
  // The cashbook's months; with a reporting period, its months and no event results.
  const charts = cashbook && !sheet
    ? trendPanel(rows, period ? period.Data.Date : e.Starts || "", period ? period.Data.To : e.Ends || "", period ? null : events, folds) + (period ? "" : budgetSlot)
    : "";
  const balances =
    "<section>" +
    head("Account balances") +
    accounts +
    (checks || balanceLine("Landmark", "Opening balance", eur(start))) +
    (float != null ? balanceLine("Wallet", "Change money issued", eur(float)) : "") +
    balanceLine("Wallet", "Unreimbursed expenses", eur(money.outstanding)) +
    '<p class="panel-foot">' +
    esc(
      e.Accounts
        ? "Account assignment enabled"
        : "Combined balance without account assignment",
    ) +
    "</p></section>";
  const steps = nextSteps(e, { first: online && e.General && !e.Closed && !opening.length && role !== "Read", work, role, pending, conflicts, device, online, canAddOpening, events });
  const columns = '<div class="columns">' + balances + steps + "</div>";
  const recent = (list) =>
    "<section>" +
    head(
      "Recent transactions",
      route(
        online && !e.General ? "Zahlungen" : "Journal",
        "All transactions",
        "text-button",
      ),
    ) +
    list +
    "</section>";
  if (folds)
    return (
      '<div class="page-head">' + title + "</div>" +
      scope +
      '<div class="kpis short">' +
      short("Book balance", balance, "featured") +
      short("Income", eur(money.receipts), "", "income") +
      short("Expenses", eur(money.paid), "", "expense") +
      short(resultTitle, eur(result), resultClass) +
      "</div>" +
      (openingText ? '<p class="kpi-note">' + openingText + "</p>" : "") +
      due +
      lead +
      recent(bookingLines(bookings(rows).slice(0, 5), workspaceRows)) +
      heldInEvents +
      waiting +
      charts +
      columns +
      // The page's closing buttons, at hand but last.
      '<div class="actions page-end"></div>'
    );
  // The cashbook's last bookings come right after its figures; an event has its result there.
  const last = recent(ledger(bookings(rows).slice(0, 6), online));
  return (
    '<div class="page-head">' +
    title +
    (!device && e.Closed
      ? ""
      : route(
          device
            ? online && !e.General
              ? "Zahlungen"
              : "Journal"
            : "Einrichtung",
          device
            ? online && !e.General
              ? "Open event transactions"
              : "Open cashbook"
            : setupAction,
          "primary",
          device ? "BookOpen" : "Laptop",
        )) +
    "</div>" +
    (eventMode
      ? tabs(online ? onlineEventTabs : eventTabs, "Veranstaltungen", address) +
        (sheet ? "" : eventCounts(rows, device, pending, conflicts, online))
      : "") +
    scope +
    '<div class="kpis' + (sheet ? "" : " four") + '">' +
    (sheet ? "" : kpi("Book balance", balance, openingText || "Opening balance recorded", "featured", made(reconciliation.book_balance_cents))) +
    // Cashbook receipts allocated to the event's counts, handed over or assigned; they count in its income.
    kpi("Income", eur(money.receipts), handed ? "In the general cashbook: " + eur(handed) : "", "", entriesOf("income")) +
    kpi("Expenses", eur(money.paid), "", "", entriesOf("expense")) +
    kpi(
      resultTitle,
      eur(result),
      eventMode
        ? "Receipts less direct and other costs"
        : "Income less expenses",
      resultClass,
      linked && (money.receipts || money.paid) ? toList("Calculated: " + sumOf(money.receipts, -money.paid)) : "",
    ) +
    "</div>" +
    due +
    (cashbook ? last : "") +
    heldInEvents +
    lead +
    waiting +
    charts +
    (sheet
      ? ""
      : columns +
    (eventMode
      ? walletTable(rows)
      : '<section class="event-strip">' +
        icon(e.General ? "BookOpen" : "CalendarDays") +
        "<div><small>Current workspace</small><h2>" +
        named(e) +
        "</h2></div>" +
        route(
          e.General ? "Journal" : "Veranstaltungen",
          e.General ? "Go to cashbook" : "Open event",
          "secondary",
        ) +
        "</section>") +
    (cashbook ? "" : last))
  );
}
