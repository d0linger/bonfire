// The booking a supporting document belongs to, chosen from the workspace's
// entries. Each says its date, text, amount and journal number and whether it
// still lacks a document; those come first, the newest on top.
import { documentedBookings, monetary, types } from "./domain.js";
import { dat, described, esc, flowAmount } from "./workplace.js";

// What no document is filed under: people and files, the documents' own
// records, and what BONFIRE keeps for itself.
const unlisted = new Set(["contact", "organization", "template", "attachment", "attachment-file", "import-source", "dispatch", "donor-link", "wallet-link"]);
// An opening balance needs no document; it stands with the other entries.
const isBooking = (r) => monetary.has(r.Kind) && r.Kind !== "opening";
const newestFirst = (a, b) =>
  (b.Data.Date || "").localeCompare(a.Data.Date || "") || (Number(b.Data.PostingOrder) || 0) - (Number(a.Data.PostingOrder) || 0);

const documentedSays = { file: "With a document", own: "Substitute receipt", none: "No receipt needed" };

// The entries a document can be filed under, in the order they are offered.
// chosen: the entry it is filed under already, offered whatever became of it.
export function pickOrder(entries, chosen = "") {
  const documented = documentedBookings(entries);
  const offered = entries.filter((r) => r.ID === chosen || (!unlisted.has(r.Kind) && !r.Data.Retired));
  const bookings = offered.filter(isBooking).sort(newestFirst);
  return [
    ...bookings.filter((r) => !documented.has(r.ID)).map((row) => ({ row, missing: true })),
    ...bookings.filter((r) => documented.has(r.ID)).map((row) => ({ row, missing: false, says: documentedSays[documented.get(row.ID)] })),
    ...offered.filter((r) => !isBooking(r)).map((row) => ({ row, missing: false })),
  ];
}

const line = ({ row, missing, says }, chosen, number) => {
  const said = [
    number && "No. " + number,
    // An income or expense says so by its sign.
    row.Kind !== "income" && row.Kind !== "expense" && (row.Data.Fields?.claimType === "invoice" ? "Outgoing invoice" : types[row.Kind]),
    isBooking(row) && (missing ? "Document missing" : says),
  ].filter(Boolean).join(" · ");
  return '<label class="assign-row pick-row"><input type="radio" name="Reference" required value="' + esc(row.ID) + '"' + (row.ID === chosen ? " checked" : "") +
    '><span class="pick-date">' + (row.Data.Date ? dat(row.Data.Date) : "") + '</span><span class="pick-text">' + described(row) + '</span><span class="num">' +
    (row.Data.Amount == null ? "" : esc(flowAmount(row))) + "</span><small>" + esc(said) + "</small></label>";
};
// numberOf: the journal number of an entry's ID.
export function bookingPicker(entries, chosen, numberOf) {
  return '<fieldset class="booking-pick"><legend><span class="required-label">Associated transaction</span></legend>' +
    '<input type="search" data-pick-search maxlength="160" autocomplete="off" aria-label="Search transactions" placeholder="Search: text, amount or date">' +
    '<div class="assign-list">' + pickOrder(entries, chosen).map((x) => line(x, chosen, numberOf.get(x.row.ID))).join("") +
    '</div><p class="hint muted" role="status" data-pick-none hidden>No entries.</p></fieldset>';
}

// Shows the entries a search finds and the chosen one, which never leaves the
// list unseen and stays chosen. Where none is chosen yet, a search that leaves
// a single entry chooses it, until it goes on to one that no longer fits;
// emptied, it leaves the choice as it is.
// found: whether the entry of an ID is found.
export function narrowPicker(box, found, searching) {
  const lines = [...box.querySelectorAll(".pick-row")].map((label) => ({ label, input: label.querySelector("input") }));
  const hits = new Set(lines.filter((x) => !searching || found(x.input.value)));
  let pick = lines.find((x) => x.input.checked);
  if (pick?.input.value === box.dataset.proposed && !hits.has(pick)) pick = undefined;
  if (searching && !pick && hits.size === 1) {
    [pick] = hits;
    box.dataset.proposed = pick.input.value;
  }
  for (const x of lines) {
    x.input.checked = x === pick;
    x.label.hidden = x !== pick && !hits.has(x);
    // The browser can ask for a choice only among entries it shows.
    x.input.required = !x.label.hidden;
  }
  if (!searching) delete box.dataset.proposed;
  box.querySelector("[data-pick-none]").hidden = hits.size > 0;
}
// The chosen entry in view within the list, which alone is scrolled.
export function showPicked(form) {
  const chosen = form.querySelector(".booking-pick input:checked")?.closest("label"), list = chosen?.parentElement;
  if (list) list.scrollTop += chosen.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - chosen.offsetHeight) / 2;
}
