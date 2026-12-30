// The cash audit on record: what the auditors of the general cashbook stated,
// and which bookings are no longer as they saw them.
import { eur, today } from "./domain.js";
import { journalNumbers } from "./exchange.js";
import { verbatim } from "./i18n.js";
import { dat, describedText, esc, icon } from "./workplace.js";

const results = { recommended: "Discharge recommended", remarks: "Discharge recommended with remarks", withheld: "Discharge not recommended" };
export const auditResults = Object.entries(results);
export const auditResult = ({ Result }) => results[Result];

const bookings = (n) => n + (n === 1 ? " booking" : " bookings");
const queries = ({ Asked, Settled }) =>
  !Asked ? "None" : Asked + (Settled < Asked ? " asked, " + (Asked - Settled) + " still open" : Asked === 1 ? " asked, settled" : Asked === 2 ? " asked, both settled" : " asked, all settled");
// The beginning of the fingerprint, in groups the eye can compare.
export const auditFingerprint = ({ Fingerprint }) => Fingerprint.slice(0, 12).toUpperCase().match(/.{4}/g).join(" ");

// What was stated, each with its title. Names and texts of the user are framed.
// day writes a date, on paper as the document does.
export const auditFacts = (audit, day = dat) => [
  ["Cash auditors", verbatim(audit.Auditors.join(", "))],
  ["Place", verbatim(audit.Place)],
  ["Bookings up to", day(audit.Until)],
  ["Compared with receipts", audit.Compared + " of " + bookings(audit.Bookings)],
  ["Queries", queries(audit)],
  ["Remarks", verbatim(audit.Note)],
].filter(([, text]) => text);

function differences({ Was, Now }, day) {
  if (!Was) return ["added since", eur(Now.Amount)];
  if (!Now) return ["no longer in this cashbook", eur(Was.Amount)];
  const told = [
    ...(Was.Amount === Now.Amount ? [] : [eur(Was.Amount) + " → " + eur(Now.Amount)]),
    ...(Was.Date === Now.Date ? [] : [day(Was.Date) + " → " + day(Now.Date)]),
    ...(Was.Label === Now.Label ? [] : ["Text before: " + verbatim(Was.Label)]),
  ];
  if (!told.length && Was.Revision !== Now.Revision) told.push("other details changed");
  const before = Was.Receipts || {}, after = Now.Receipts || {}, ids = Object.keys(after);
  const added = ids.filter((id) => !(id in before)).length, removed = Object.keys(before).filter((id) => !(id in after)).length;
  const changed = ids.filter((id) => id in before && before[id] !== after[id]).length;
  return [
    ...told,
    ...(added ? [added === 1 ? "1 receipt added" : added + " receipts added"] : []),
    ...(removed ? [removed === 1 ? "1 receipt removed" : removed + " receipts removed"] : []),
    ...(changed ? [changed === 1 ? "1 receipt changed" : changed + " receipts changed"] : []),
  ];
}

// The bookings that are no longer as they were audited, each with its number,
// what it is, what is different, and who changed it when. id is empty for one
// that is not in the cashbook any more.
export function auditChanges(audit, entries, day = dat) {
  const changes = audit.Changes || [];
  if (!changes.length) return [];
  const found = new Map(journalNumbers(entries).map(({ row, number }) => [row.ID, { row, number }]));
  return changes.map((change) => {
    const { ID, Was, By, At } = change, now = found.get(ID);
    return {
      id: now ? ID : "",
      // The signed protocol goes by the numbers of its day.
      number: !now ? "Then No. " + Was.Number : "No. " + now.number + (!Was || Was.Number === now.number ? "" : ", then No. " + Was.Number),
      label: now ? describedText(now.row) : verbatim(Was.Label),
      text: [...differences(change, day), ...(At ? [day(today(new Date(At))) + " by " + verbatim(By)] : [])],
    };
  });
}

const act = (what, id, text, look = "secondary") =>
  '<button type="button" class="' + look + '" data-cash-audit="' + what + '"' + (id ? ' data-audit="' + esc(id) + '"' : "") + (what === "protocol" || what === "show" ? "" : ' aria-haspopup="dialog"') + ">" + text + "</button>";
const heading = (audit, tag) =>
  "<" + tag + ' class="audit-verdict">' + icon(audit.Result === "withheld" ? "TriangleAlert" : "Check") + "<span><strong>" + esc("Audited on " + dat(audit.Day)) + "</strong> · " + esc(auditResult(audit)) + "</span></" + tag + ">";
const actions = (audit, mayRecord) =>
  '<div class="actions">' + act("protocol", audit.ID, "Protocol as a PDF") + (mayRecord ? act("edit", audit.ID, "Edit") : "") + "</div>";

const changedText = (n) => (n === 1 ? "Changed since the audit: 1 booking" : "Changed since the audit: " + n + " bookings");
const shown = 8;
function changesPanel(changes) {
  if (!changes.length) return '<p class="muted">No booking and no receipt of the audited books has changed since.</p>';
  const lines = (list) => "<ul>" + list.map(({ id, number, label, text }) =>
    "<li><span><strong>" + esc(number) + "</strong> " + esc(label) + " · " + esc(text.join(" · ")) + "</span>" + (id ? act("show", id, "View", "text-button") : "") + "</li>").join("") + "</ul>";
  return '<div class="audit-changes"><p><strong>' + esc(changedText(changes.length)) + "</strong></p>" + lines(changes.slice(0, shown)) +
    (changes.length > shown ? "<details><summary>" + esc("Show " + (changes.length - shown) + " more") + "</summary>" + lines(changes.slice(shown)) + "</details>" : "") + "</div>";
}

// The closing page's part. mayRecord: whoever keeps the books records it.
export function cashAuditSection(s, entries, mayRecord) {
  const title = '<h3 id="cash-audit" tabindex="-1">Cash audit</h3>';
  if (!s.event.General) return title + "<p>It is recorded on the closing page of the general cashbook.</p>";
  const [latest, ...earlier] = s.cashAudits || [];
  if (!latest)
    return title + "<p>No cash audit recorded.</p>" + (mayRecord
      ? '<p class="muted">Once the auditors have compared the books with the receipts, record who audited and with what result. From then on this page names every booking changed afterwards.</p>' + act("record", "", "Record cash audit")
      : "");
  return title + '<div class="cash-audit"><div class="audit-head">' + heading(latest, "p") + actions(latest, mayRecord) + '</div><dl class="booking-facts">' +
    [...auditFacts(latest), ["Fingerprint of the books", auditFingerprint(latest)]].map(([name, text]) => "<dt>" + name + "</dt><dd>" + esc(text) + "</dd>").join("") +
    "</dl>" + changesPanel(auditChanges(latest, entries)) + "</div>" +
    (earlier.length ? '<details class="earlier-audits"><summary>' + esc("Earlier audits (" + earlier.length + ")") + "</summary><ul>" + earlier.map((audit) => "<li>" + heading(audit, "p") + actions(audit, mayRecord) + "</li>").join("") + "</ul></details>" : "") +
    (mayRecord ? act("record", "", "Record another cash audit") : "");
}

// What a closing report says about the audit on record, nothing without one.
// day writes a date as the report does.
export function auditSummary({ cashAudits }, day) {
  const audit = cashAudits?.[0];
  return audit ? [day(audit.Day), verbatim(audit.Auditors.join(", ")), auditResult(audit), ...(audit.Changes?.length ? [changedText(audit.Changes.length)] : [])].join(" · ") : "";
}
