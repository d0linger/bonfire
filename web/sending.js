// Whether an issued original went out, as the person who sent it notes it:
// the way and the day. BONFIRE sends nothing itself. A note is an entry of its
// own beside the original (kind "dispatch"). Its status goes with the way, as
// notes made before December 2026 have the status alone.
import { eur, financialLabel } from "./domain.js";
import { dat, esc, own } from "./workplace.js";

/** @typedef {{ ID: string, Kind: string, Revision: number, Data: Record<string, any> }} Row */
/** @typedef {{ row: Row, number: number, date: string, name: string, recipient: string, amount: number | null, replacedBy: number | null, overtaken: boolean }} Original */

const ways = { email: "By email", post: "By post", hand: "Handed over in person" };
const removed = "Vermerk aufgehoben";

// Every note by the original it belongs to, one taken back included: the next
// save follows on from it.
/** @param {Row[]} rows */
export const sendingNotes = (rows) => new Map(rows.filter((r) => r.Kind === "dispatch").map((r) => [r.Data.Reference, r]));
/** @param {Original} item @param {Map<string, Row>} notes */
export const noteOf = (item, notes) => {
  const note = notes.get(item.row.ID);
  return note?.Data.Status === removed ? undefined : note;
};
// An original replaced by a correction or a later reminder needs no sending.
/** @param {Original} item @param {Map<string, Row>} notes */
export const unsent = (item, notes) => item.replacedBy === null && !item.overtaken && !noteOf(item, notes);

const caption = (item) => esc("No. " + item.number) + " · " + dat(item.date) + " · " + item.name + (item.recipient ? " · " + own(item.recipient) : "");

// What the lists say about an original. A closed workspace takes no notes any
// more, so nothing is left to do there.
/** @param {Original} item @param {Map<string, Row>} notes @param {{ closed: boolean, writable: boolean }} space */
export function sendingState(item, notes, { closed, writable }) {
  const note = noteOf(item, notes), waits = unsent(item, notes);
  if (!note && !waits) return "";
  const state = note
    ? "<span>" + (ways[note.Data.Fields?.way] || financialLabel(note.Data.Status)) + "</span> <span>" + dat(note.Data.Date) + "</span>" + (said(note) ? "<small>" + own(said(note)) + "</small>" : "")
    : closed ? '<span class="muted">No dispatch record</span>' : '<span class="st warn">Not sent yet</span>';
  return '<div class="sending">' + state +
    (writable ? '<button type="button" class="text-button" data-sending="' + esc(item.row.ID) + '" aria-haspopup="dialog">' + (note ? "Change" : "Record sending") + "</button>" : "") + "</div>";
}
// What a person wrote; without it the note holds the way.
const said = (note) => (note.Data.Note === ways[note.Data.Fields?.way] ? "" : note.Data.Note || "");

// The fields for one original, or for several to tick that went the same way
// on the same day.
/** @param {Original[]} items @param {Row | undefined} note @param {string} way @param {string} today */
export function sendingFields(items, note, way, today) {
  const chosen = note?.Data.Fields?.way || way;
  const tick = (what, text) => '<button type="button" class="secondary" data-tick="' + what + '">' + text + "</button>";
  return (
    (items.length === 1
      ? '<p class="whole">' + caption(items[0]) + "</p>"
      : '<p class="whole">Tick what went out the same way on the same day.</p>' +
        '<div class="actions whole" role="group" aria-label="Select">' + tick("all", "All") + tick("", "None") + '<span class="ticked" role="status"></span></div>' +
        '<div class="assign-list whole" role="group" aria-label="Issued originals">' +
        items.map((item) => '<label class="assign-row"><input type="checkbox" name="original" value="' + esc(item.row.ID) + '"><span>' + caption(item) + '</span><span class="num">' + (item.amount == null ? "" : eur(item.amount)) + "</span></label>").join("") +
        "</div>") +
    '<label>How it was sent<select name="way" required><option value="">Choose an option</option>' +
    Object.entries(ways).map(([value, text]) => '<option value="' + value + '"' + (value === chosen ? " selected" : "") + ">" + text + "</option>").join("") +
    '</select></label><label>Sent on<input name="date" type="date" required max="' + today + '" value="' + esc(note?.Data.Date || today) + '"></label>' +
    '<label>Note (optional)<input name="note" type="text" minlength="3" maxlength="500" value="' + esc(note ? said(note) : "") + '"></label>'
  );
}
/** @param {HTMLFormElement} form */
export function bindTicks(form) {
  const boxes = /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll('[name="original"]')]);
  if (!boxes.length) return;
  const count = () => { form.querySelector(".ticked").textContent = boxes.filter((box) => box.checked).length + " of " + boxes.length + " ticked"; };
  form.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("[data-tick]");
    if (!button) return;
    for (const box of boxes) box.checked = button.getAttribute("data-tick") === "all";
    count();
  });
  form.addEventListener("change", count);
  count();
}

// Which of the chosen originals are still to be noted, by the notes there were
// when the form opened and those there are now. One made or changed elsewhere
// meanwhile stays as it is, unless it says the same: then it is this one, saved
// before with its answer lost.
/** @param {Original[]} chosen @param {Map<string, Row>} opened @param {Map<string, Row>} notes @param {{ way?: string, date: string, text?: string }} given */
export function stillToNote(chosen, opened, notes, given) {
  const same = (item) => opened.get(item.row.ID)?.Revision === notes.get(item.row.ID)?.Revision;
  const says = (item) => {
    const now = notes.get(item.row.ID)?.Data, [, then] = sendingEntry(item, notes, given);
    return ["Status", "Date", "Note"].every((key) => now?.[key] === then[key]) && now?.Fields?.way === then.Fields?.way;
  };
  return { open: chosen.filter(same), taken: chosen.filter((item) => !same(item) && !says(item)) };
}

// The entry that notes it, for the saves of web/app.js. Without a way the note
// is taken back.
/** @param {Original} item @param {Map<string, Row>} notes @param {{ way?: string, date: string, text?: string }} given */
export const sendingEntry = (item, notes, { way = "", date, text = "" }) => [
  "dispatch",
  {
    Label: "Receipt " + item.number,
    Date: date,
    Reference: item.row.ID,
    Status: !way ? removed : way === "hand" ? "Extern übergeben" : "Extern versandt",
    Note: text || ways[way] || "Note removed",
    ...(way && { Fields: { way } }),
  },
  "dispatch:" + item.row.ID,
  notes.get(item.row.ID)?.Revision || 0,
];
