// @ts-check
// Several invoices issued in one run, on the documents page: the sponsors to
// tick, the one question about them, how far the run is and what it issued.
// Which invoices are due and what a run asks for is decided in documents.js.
import { eur } from "./domain.js";
import { esc, own } from "./workplace.js";

/** @typedef {{ID: string, Kind: string, Data: Record<string, any>}} Row */
/** @typedef {{row: Row, claim: Row, contact?: Row, name: string, paid: number, lacks: string}} Due an invoice to issue: the
 *   booking it is for, its pledge, whose it is, how that one is called, what was paid of it, and what it lacks */
/** @typedef {{items: {number: number}[], failed: boolean}} Issued what a run issued; failed: it ended before the last one */

/** @param {Due[]} due */
const total = (due) => eur(due.reduce((sum, { row }) => sum + row.Data.Amount, 0));

/** How many of those due are ticked, and what they come to. @param {Due[]} due @param {string[]} ticked */
export function runCount(due, ticked) {
  const of = ticked.length + " of " + due.length, one = due.length === 1;
  return (
    (due.some(({ row, claim }) => row !== claim) ? (one ? of + " payment" : of + " payments")
      : due.some(({ claim }) => claim.Data.Fields?.claimType === "invoice") ? (one ? of + " invoice" : of + " invoices")
        : one ? of + " sponsor" : of + " sponsors") +
    " · " + total(due.filter(({ row }) => ticked.includes(row.ID)))
  );
}

/**
 * The sponsors to tick. One whose invoice lacks something cannot be, and says
 * what it is and where it is put right.
 * @param {Due[]} due @param {string[]} ticked @param {(row: Row) => string} about what is said of a booking below its name
 */
export function runFields(due, ticked, about) {
  const line = ({ row, claim, contact, name, paid, lacks }) => {
    const tag = lacks ? "div" : "label";
    return (
      "<" + tag + ' class="assign-row"><input type="checkbox" name="invoices" value="' + esc(row.ID) + '"' +
      (lacks ? ' disabled aria-label="' + esc(name) + '"' : ticked.includes(row.ID) ? " checked" : "") + "><span><strong>" + own(name) + '</strong></span><span class="num">' + esc(eur(row.Data.Amount)) + "</span><small>" +
      [
        // Without a contact the booking itself is named above.
        contact ? about(row) : "",
        row === claim && claim.Data.Fields?.pledge === "Offen" ? "Pledge open" : "",
        paid && row === claim ? esc(eur(paid) + " already paid") : "",
        lacks ? '<button type="button" class="text-button" ' + (contact ? 'data-run-contact="' + esc(contact.ID) : 'data-show-booking="' + esc(claim.ID)) + '">' + lacks + "</button>" : "",
      ].filter(Boolean).join(" · ") +
      "</small></" + tag + ">"
    );
  };
  return (
    '<fieldset class="doc-run wide"><legend class="visually-hidden">Invoices to issue</legend><div class="doc-run-head"><strong id="run-count" role="status">' + esc(runCount(due, ticked)) +
    "</strong>" + (due.every(({ lacks }) => lacks) ? "" : '<button type="button" class="secondary" data-run="ticks">' + (ticked.length ? "None" : "All") + "</button>") + "</div>" +
    '<div class="assign-list' + (due.length > 15 ? " long" : "") + '">' + due.map(line).join("") + "</div></fieldset>"
  );
}

/**
 * The buttons below: to issue those ticked, or the question about them.
 * @param {Due[]} due @param {string[]} chosen those ticked
 * @param {{next: number, left: number, asking: boolean, sources: string, done?: Issued}} state next: the number the first one
 *   gets, left: how many there are, sources: what the documents are made from, done: the run before
 */
export function runActions(due, chosen, { next, left, asking, sources, done }) {
  const ticked = due.filter(({ row }) => chosen.includes(row.ID)), n = ticked.length, last = next + n - 1, enough = left >= n;
  const issued = done?.items.length || 0, first = done?.items[0]?.number, final = done?.items[issued - 1]?.number;
  const before = issued
    ? '<div class="doc-issued"><p>' + esc(issued === 1 ? "1 original was issued: No. " + first + "." : issued + " originals were issued: No. " + first + " to " + final + ".") +
      (done.failed && n ? " <span>The others are still ticked.</span>" : "") + '</p><div class="actions"><button type="button" class="secondary" data-run="again">' +
      esc(issued === 1 ? "Download PDF" : "Download PDF (" + issued + " invoices)") + "</button></div></div>"
    : "";
  if (!due.length) return before;
  if (asking && n && enough)
    return (
      before + '<div class="doc-confirm" role="group" aria-label="Issue original"><p><strong>' +
      esc(n === 1 ? "Issue original no. " + next + "?" : "Issue " + n + " originals? No. " + next + " to " + last) + "</strong></p><p>" +
      esc(n === 1 ? total(ticked) + ". An issued invoice can only be corrected." : "Together " + total(ticked) + ". After that there is one PDF to print, with one invoice per sponsor. Issued invoices can only be corrected.") +
      '</p><div class="actions"><button type="button" data-act="docIssue" data-number="' + next + '" data-sources="' + esc(sources) + '">' + esc(n === 1 ? "Yes, issue" : "Yes, issue " + n) +
      '</button><button type="button" class="secondary" data-act="docCancel">Cancel</button></div></div>'
    );
  return (
    before + '<div class="actions"><button type="button" data-act="docConfirm"' + (n && enough ? "" : " disabled") + ">" + esc(n > 1 ? "Issue " + n + " originals" : "Issue original") + '</button></div><p class="doc-hint">' +
    esc(
      !left ? "No receipt numbers are available, so no original can be issued."
        : due.every(({ lacks }) => lacks) ? "First add what the list says is missing."
          : !n ? "Tick at least one."
            : !enough ? "Only " + left + " receipt numbers are available. Tick no more than that."
              : n === 1 ? "The original receives receipt number " + next + " and is archived. After that it can only be corrected."
                : "The originals receive receipt numbers " + next + " to " + last + " and are archived. After that they can only be corrected.",
    ) + "</p>"
  );
}

/**
 * How far the run is, in place of the buttons. Only its texts change from one
 * to the next, so a click on Stop is not lost.
 * @param {HTMLElement | null} place @param {number} n @param {number} of @param {string} name whose invoice is being issued
 */
export function showRun(place, n, of, name) {
  if (!place) return;
  if (!place.querySelector(".doc-running"))
    place.innerHTML =
      '<div class="doc-confirm doc-running"><p><strong></strong></p><p translate="no"></p><div class="actions"><button type="button" class="secondary" data-run="stop">Stop after this one</button></div></div>';
  const [count, whom] = place.querySelectorAll("p");
  count.firstElementChild.textContent = "Issuing original " + n + " of " + of + " …";
  whom.textContent = name;
  if (n === of) place.querySelector(".actions")?.remove();
}
