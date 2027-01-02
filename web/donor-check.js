// The report on a calendar year's donations: the tax office expects it by the end of February of the next year, each
// donation with its donor's first name, last name and date of birth. The overview says what is left to do, and the page of
// the donations offers what their descriptions already name, to be compared and taken over. Loaded once there is something
// to report.
import { button, dat, esc, eur, field, form, own, select, taskBody, verbatim } from "./shared.js";
import { donorIn, nameIn } from "./donor-text.js";

const daysLeft = (until, day) => Math.round((Date.parse(until) - Date.parse(day)) / 86400000);
const timeLeft = (days) => (days < 0 ? "Overdue" : days === 0 ? "Due today" : days === 1 ? "1 day left" : days + " days left");

/** The report with the days left for it, where the period shown is the one now due. */
const dueLine = (due, period, day) => (due?.Year === period ? "Donation report " + period + " · " + timeLeft(daysLeft(due.Until, day)) : "");

/** The same on a computer, as a line of what is to be done: what those donations lack whose text does not name the donor. */
export function dueTask({ Year, Until, Open }, day) {
  const days = daysLeft(Until, day), read = Open.filter((text) => donorIn(text, Year + "-12-31")).length, rest = Open.length - read;
  const said = [
    rest && (rest === 1 ? "1 donation lacks a name or date of birth" : rest + " donations lack a name or date of birth"),
    read && (read === 1 ? "1 donor can be taken from the text" : read + " donors can be taken from the text"),
    !Open.length && "All details are there, ready to be approved and sent",
  ].filter(Boolean).join(" · ");
  return '<button type="button" class="task' + (days < 0 ? " overdue" : "") + '" data-act="checkDonors">' + taskBody("HeartHandshake", esc("Donation report " + Year + " · " + timeLeft(days)), said) + "</button>";
}

/** What the overview of a phone says: the server's count (donations_due.go), its open texts read here. day: today. */
export function dueCard({ Year, Until, Total, Open }, day) {
  const days = daysLeft(Until, day), last = Number(Until.slice(8));
  const read = Open.filter((text) => donorIn(text, Year + "-12-31")).length, rest = Open.length - read;
  const said = [
    days < 0 ? "It was due at the tax office on " + last + " February." : "To the tax office by " + last + " February.",
    read ? "The text of " + read + " of " + Total + " donations already names the donor and the date of birth" + (rest ? ", " + rest + " still to be settled." : ".")
      : rest ? rest + " of " + Total + " donations still to be settled."
        : "The donors' details are complete. Approve the report and send it; this note goes once it is recorded as submitted.",
  ];
  return '<section class="donations-due' + (days < 0 ? " overdue" : "") + '" aria-labelledby="donations-due-title"><div class="panel-head"><h2 id="donations-due-title">' +
    esc("Donation report " + Year) + "</h2><strong>" + esc(timeLeft(days)) + "</strong></div><p>" + said.map((text) => "<span>" + esc(text) + "</span>").join(" ") +
    "</p>" + button("checkDonors", Open.length ? "Check donors" : "Open the report") + "</section>";
}

const keyOf = (c) => c.space + "|" + c.id;
// A donation's own fields, shown below its text: its day and amount, the event it is of, that it is booked as an income, and
// what a closer look needs.
const about = (c, ...more) => "<small>" + [dat(c.day), eur(c.amount), c.where && own(c.where), c.income && "<span>booked as income</span>", ...more].filter(Boolean).join(" · ") + "</small>";
const place = (c) => ' data-donor="' + esc(c.id) + '" data-donor-space="' + esc(c.space) + '"';
const rowAct = (c, act, title, look = "secondary") =>
  '<button type="button" class="' + look + '" ' + act + ' aria-haspopup="dialog" aria-label="' + esc(title + ": " + verbatim(c.text || "—")) + '">' + title + "</button>";
/** Whether a contact is the person named: by its first and last name, else by the words of its name in any order. */
export function isPerson({ Label = "", Fields: { given = "", family = "" } = {} }, person) {
  const words = (...names) => names.join(" ").toLocaleLowerCase("de").split(/\s+/).filter(Boolean).sort().join(" ");
  return words(given, family) === words(person.given, person.family) || (!given && !family && words(Label) === words(person.given, person.family));
}

// The donors read from the descriptions, each to be compared, corrected or left out. typed: what was changed before the page
// was drawn anew.
function foundBox(found, typed, line, day) {
  const cell = (title, name, value, more, below = "") =>
    '<td data-label="' + title + '"><input name="' + name + '" aria-label="' + title + '" value="' + esc(value) + '" required' + more + ">" + below + "</td>";
  const rows = found.map((c) => {
    const read = typed?.get(keyOf(c)) || c.person, off = read.off ? " disabled" : "";
    return "<tr" + place(c) + '><td class="donor-take"><input type="checkbox" name="take" aria-label="' + esc("Take over: " + verbatim(c.text)) + '"' + (off ? "" : " checked") + "></td>" +
      '<th scope="row">' + own(c.text) + about(c, c.contact && !isPerson(c.contact.Data, read) && "<span>Contact so far:</span> " + own(c.contact.Data.Label)) +
      (c.notes ? rowAct(c, "data-donor-withhold", "Not to be reported", "text-button") : "") + "</th>" +
      cell("First name", "given", read.given, off, c.person.turns ? '<button type="button" class="text-button" data-swap-names>Swap names</button>' : "") +
      cell("Last name", "family", read.family, off) + cell("Born on", "birth", read.birth, ' type="date" max="' + (c.day < day ? c.day : day) + '"' + off) + "</tr>";
  });
  const taken = found.filter((c) => !typed?.get(keyOf(c))?.off).length;
  return '<form id="donor-takeover" class="donor-box"><div class="panel-head"><h3 tabindex="-1">' + esc(found.length === 1 ? "1 donor is already in the text" : found.length + " donors are already in the text") + "</h3>" +
    (line ? "<strong>" + esc(line) + "</strong>" : "") + "</div><p>Name and date of birth were read from the description. Please compare them, then take them over.</p>" +
    '<div class="card-list"><table><thead><tr><th aria-label="Take over"></th><th>Donation</th><th>First name</th><th>Last name</th><th>Born on</th></tr></thead><tbody>' + rows.join("") +
    '</tbody></table></div><div class="actions"><button' + (taken ? "" : " disabled") + ">" + esc(takeOver(taken)) + "</button></div></form>";
}
const takeOver = (n) => (n === 1 ? "Take over 1 donor" : "Take over " + n + " donors");

// Those whose donor is not in the text, or cannot be entered from here: they are completed one by one, or not reported.
function openBox(open, line) {
  const rows = open.map((c) =>
    "<li" + place(c) + "><div><strong>" + own(c.text || "—") + "</strong>" + about(c, c.contact && "<span>Contact so far:</span> " + own(c.contact.Data.Label)) +
    (c.way ? "" : "<small>" + esc(c.fixed ? "This entry belongs to a closed period." : "Correct it in its own workspace") + "</small>") + '</div><div class="entry-actions">' +
    (c.way ? rowAct(c, "data-donor-details", "Add details") : "") + (c.notes ? rowAct(c, "data-donor-withhold", "Not to be reported") : "") +
    "</div></li>");
  // Most lack all but the text; one that names a date of birth all the same is not told it had none.
  const dated = open.some((c) => c.contact?.Data.Fields?.birth || donorIn(c.text, c.day)), one = open.length === 1;
  const title = dated ? (one ? "1 donation without all of the donor's details" : open.length + " donations without all of the donor's details")
    : one ? "1 donation without a date of birth" : open.length + " donations without a date of birth";
  return '<section class="donor-box"><div class="panel-head"><h3 tabindex="-1">' +
    esc(title) +
    "</h3>" + (line ? "<strong>" + esc(line) + "</strong>" : "") + '</div><ul class="donor-open">' + rows.join("") + "</ul></section>";
}

/**
 * The donations that lack their donor's details, as the page describes them (app.js, donorCases): those named in the text in
 * one box to be taken over together, the others in a second one.
 */
export function donorBoxes(cases, { typed, due, period, day }) {
  const found = [], open = [], line = dueLine(due, period, day);
  for (const c of [...cases].sort((a, b) => a.day.localeCompare(b.day) || a.text.localeCompare(b.text, "de"))) {
    c.person = c.way ? donorIn(c.text, c.day) : null;
    (c.person ? found : open).push(c);
  }
  return (found.length ? foundBox(found, typed, line, day) : "") + (open.length ? openBox(open, found.length ? "" : line) : "");
}

const rowsOf = (list) => [...list.querySelectorAll("tr[data-donor]")].map((row) => {
  const value = (name) => row.querySelector("[name=" + name + "]").value.trim();
  return { key: row.dataset.donorSpace + "|" + row.dataset.donor, off: !row.querySelector("[name=take]").checked, given: value("given"), family: value("family"), birth: value("birth") };
});
/** What the first box holds now, by donation. */
export const typedIn = (list) => new Map(rowsOf(list).map(({ key, ...row }) => [key, row]));

// A row left out asks for nothing, and the button says how many are taken over.
document.addEventListener("change", ({ target }) => {
  const list = target.closest?.("#donor-takeover");
  if (!list || target.name !== "take") return;
  for (const input of target.closest("tr").querySelectorAll("input:not([name=take])")) input.disabled = !target.checked;
  const taken = list.querySelectorAll("[name=take]:checked").length, act = list.querySelector(".actions button");
  act.textContent = takeOver(taken);
  act.disabled = !taken;
});
document.addEventListener("click", ({ target }) => {
  const row = target.closest?.("[data-swap-names]")?.closest("tr");
  if (!row) return;
  const [given, family] = ["given", "family"].map((name) => row.querySelector("[name=" + name + "]"));
  [given.value, family.value] = [family.value, given.value];
  given.dispatchEvent(new Event("input", { bubbles: true }));
});

const heading = (c) => "<p>" + own(c.text || "—") + about(c) + "</p>";
/** The donor of one donation: a person by name and date of birth, or a contact. again: another one than the one it has. */
export function detailsForm(c, picker, again) {
  const contact = c.contact?.Data, known = contact?.Fields || {}, named = known.given || known.family ? { given: known.given, family: known.family, birth: known.birth } : null;
  const person = again ? {} : named || donorIn(c.text, c.day) || nameIn(contact?.Label || "") || nameIn(c.text) || {}, mode = again ? "contact" : "person";
  const part = (name, inner) => '<div class="donor-' + name + '" data-choice-of="donorMode" data-choice="' + name + '"' + (name === mode ? "" : " hidden") + ">" + inner + "</div>";
  return heading(c) + (c.way === "beside" ? "<p>The donation stays as its fiscal year was closed. The reporting data name the donor assigned here.</p>" : "") +
    form("donor-details",
      '<fieldset class="donor-choice"><legend>Donor</legend><div class="segmented">' +
        [["person", "Person"], ["contact", "From contacts"]].map(([value, title]) => '<label><input type="radio" name="donorMode" value="' + value + '"' + (value === mode ? " checked" : "") + "> " + title + "</label>").join("") + "</div>" +
        part("person", field("given", "First name", "text", true, person.given || "") + field("family", "Last name", "text", true, person.family || "") +
          field("birth", "Date of birth", "date", true, person.birth || "").replace("9999-12-31", c.day)) +
        part("contact", picker) + "</fieldset>" + (again ? field("reason", "Reason", "text", true) : ""),
      again ? "Change donor" : "Add details", button("cancel", "Cancel", true));
}

const reasons = ["Company or association", "Date of birth not known", "The donor wants no report", "Collected from several people"];
/** Why a donation is not reported: one of the usual reasons, or another one in words. */
export const withholdForm = (c) =>
  heading(c) + '<p class="hint">The booking itself stays as it is. Who wants to deduct the donation from tax has to be reported.</p>' +
  form("donor-withhold", select("why", "Reason", [...(c.income ? ["Not a donation"] : []), ...reasons].map((reason) => [reason, reason]).concat([["other", "Another reason"]])) +
    '<div data-choice-of="why" data-choice="other" hidden>' + field("reason", "Which reason?", "text", true) + "</div>",
  "Do not report", button("cancel", "Cancel", true));
