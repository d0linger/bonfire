// The bookings whose receipt slips go into one PDF, chosen from those the
// cashbook shows, and whether their receipts are printed below them. A search
// narrows the list and leaves the ticks alone.
import { searchExample } from "./booking-search.js";
import { dat, documentMarks, esc } from "./workplace.js";

const states = { fresh: "Not printed yet", changed: "Changed since printing", printed: "Printed" };
// As it was chosen last, until the page is loaded again.
let below = false;

const row = (x) =>
  '<label class="assign-row"><input type="checkbox" name="slip" value="' + esc(x.ID) + '" data-state="' + x.state + '"' + (x.documented ? " data-documented" : "") + "><span>" +
  esc("No. " + x.number) + " · " + dat(x.date) + " · " + x.type + " · " + x.text + (documentMarks[x.documented] || "") + '</span><span class="num">' + esc(x.amount) + "</span>" +
  "<small" + (x.state === "changed" ? ' class="warning"' : "") + ">" + states[x.state] + "</small></label>";

// list: [{ ID, number, date, type, text, amount, state, documented }], type and
// text as markup; documented: "file" where it has a receipt, "own" where it has a substitute for one.
export function slipFields(list) {
  const tick = (what, text) => '<button type="button" class="secondary" data-slip-tick="' + what + '">' + text + "</button>";
  const any = (state) => list.some((x) => x.state === state);
  return (
    '<div class="actions slip-ticks" role="group" aria-label="Select">' +
    (any("fresh") ? tick("fresh", states.fresh) : "") +
    (any("changed") ? tick("changed", states.changed) : "") +
    tick("all", "All") + tick("none", "None") +
    '</div><label class="search">Search by text, amount or date<input type="search" name="slipSearch" maxlength="160" autocomplete="off" placeholder="' + searchExample + '"></label>' +
    (list.some((x) => x.documented) ? '<label class="slip-below"><input type="checkbox" name="below"' + (below ? " checked" : "") + '> <span>Print each receipt below its slip<small>Such a slip has a sheet of its own; further pages follow on the next one.</small></span></label>' : "") +
    // Above the list: on a phone the end of the dialog is out of view.
    '<p class="slip-count" role="status"></p>' +
    '<div class="assign-list" role="group" aria-label="Entries">' + list.map(row).join("") + "</div>"
  );
}

// find: gives for a query the test whether the entry of an ID is found by it.
export function bindSlips(form, find) {
  const boxes = [...form.querySelectorAll('[name="slip"]')], search = form.elements.slipSearch;
  const hidden = (box) => box.parentElement.hidden;
  const count = () => {
    const ticked = boxes.filter((box) => box.checked), n = ticked.length, pages = Math.ceil(n / 2);
    const unseen = ticked.filter(hidden).length;
    // How many sheets receipts take shows only once they are drawn.
    const documented = form.elements.below?.checked ? ticked.filter((box) => box.dataset.documented != null).length : 0;
    form.querySelector(".slip-count").textContent =
      (!n ? "Tick the entries to print."
        : documented && n === 1 ? "1 receipt slip with its receipt"
        : documented === n ? n + " receipt slips, each with its receipt"
        : documented ? n + " receipt slips, " + documented + " of them with a receipt"
        : n === 1 ? "1 receipt slip on 1 page"
        : pages === 1 ? "2 receipt slips on 1 page"
        : n + " receipt slips on " + pages + " pages") +
      (unseen ? " · " + unseen + " of them hidden by the search" : "");
  };
  search.addEventListener("input", () => {
    const found = search.value.trim() ? find(search.value) : () => true;
    for (const box of boxes) box.parentElement.hidden = !found(box.value);
    count();
  });
  // Enter in the search looks no further; it must not print.
  search.addEventListener("keydown", (event) => event.key === "Enter" && event.preventDefault());
  // A shortcut sets the entries the search shows.
  form.addEventListener("click", (event) => {
    const what = event.target.closest("[data-slip-tick]")?.dataset.slipTick;
    if (!what) return;
    for (const box of boxes) if (!hidden(box)) box.checked = what === "all" || box.dataset.state === what;
    count();
  });
  form.addEventListener("change", () => {
    // A list without a receipt does not ask, and leaves the choice as it was.
    if (form.elements.below) below = form.elements.below.checked;
    count();
  });
  count();
}
