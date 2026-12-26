// The bookings whose receipt slips go into one PDF, chosen from those the
// cashbook shows. A search narrows the list and leaves the ticks alone.
import { searchExample } from "./booking-search.js";
import { dat, esc } from "./workplace.js";

const states = { fresh: "Not printed yet", changed: "Changed since printing", printed: "Printed" };

const row = (x) =>
  '<label class="assign-row"><input type="checkbox" name="slip" value="' + esc(x.ID) + '" data-state="' + x.state + '"><span>' +
  esc("No. " + x.number) + " · " + dat(x.date) + " · " + x.type + " · " + x.text + '</span><span class="num">' + esc(x.amount) + "</span>" +
  "<small" + (x.state === "changed" ? ' class="warning"' : "") + ">" + states[x.state] + "</small></label>";

// list: [{ ID, number, date, type, text, amount, state }], type and text as markup.
export function slipFields(list) {
  const tick = (what, text) => '<button type="button" class="secondary" data-slip-tick="' + what + '">' + text + "</button>";
  const any = (state) => list.some((x) => x.state === state);
  return (
    '<div class="actions slip-ticks" role="group" aria-label="Select">' +
    (any("fresh") ? tick("fresh", states.fresh) : "") +
    (any("changed") ? tick("changed", states.changed) : "") +
    tick("all", "All") + tick("none", "None") +
    '</div><label class="search">Search by text, amount or date<input type="search" name="slipSearch" maxlength="160" autocomplete="off" placeholder="' + searchExample + '"></label>' +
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
    form.querySelector(".slip-count").textContent =
      (!n ? "Tick the entries to print."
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
  form.addEventListener("change", count);
  count();
}
