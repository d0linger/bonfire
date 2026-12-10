// Cashbook bookings assigned to an event. They stay in the general cashbook
// with their amounts and count once, in the event's result.
import { assignedAmount, assignedRows, assignedSummary, eur, sheetRows, types } from "./domain.js";
import { dat, esc, own } from "./workplace.js";

// The booking's journal number, its place in the fiscal year's cashbook as the
// reviewer's sheet numbers it. Where an import came from shows in its details.
export const journalNumber = (b) => (b.Number ? String(b.Number) : "");

const signed = (b) => assignedAmount({ Data: { Type: b.Kind, Amount: b.Amount } });
const describe = (b) =>
  (b.Label ? own(b.Label) : "Cashbook booking") +
  (b.Reference && !b.Reference.startsWith("source:") ? " · " + own(b.Reference) : "");

export function assignedPanel(list = [], may = false) {
  if (!list.length && !may) return "";
  const total = assignedSummary(assignedRows(list));
  const rows = list
    .map(
      (b) =>
        "<tr><td>" +
        dat(b.Date) +
        "</td><td>" +
        esc(journalNumber(b)) +
        "</td><td>" +
        esc(types[b.Kind] || b.Kind) +
        "</td><td>" +
        describe(b) +
        '</td><td class="num">' +
        eur(signed(b)) +
        "</td>" +
        (may
          ? '<td><button type="button" class="secondary" aria-haspopup="dialog" data-unassign-booking="' +
            esc(b.ID) +
            '">Remove</button></td>'
          : "") +
        "</tr>",
    )
    .join("");
  return (
    '<section class="assigned-bookings"><div class="panel-head"><h2>Bookings from the cashbook</h2>' +
    (may
      ? '<button type="button" class="secondary" aria-haspopup="dialog" data-assign-bookings>Assign cashbook bookings</button>'
      : "") +
    "</div><p class=\"muted\">They stay in the cashbook and count once, in this event's result.</p>" +
    (list.length
      ? '<div class="list"><table><thead><tr><th scope="col">Date</th><th scope="col">No.</th><th scope="col">Transaction</th><th scope="col">Description</th><th scope="col" class="num">Amount</th>' +
        (may ? '<th aria-label="Actions"></th>' : "") +
        "</tr></thead><tbody>" +
        rows +
        '</tbody><tfoot><tr><th scope="row" colspan="4">Income ' +
        eur(total.receipts) +
        " · Expenses " +
        eur(total.costs) +
        '</th><td class="num">' +
        eur(total.result) +
        "</td>" +
        (may ? "<td></td>" : "") +
        "</tr></tfoot></table></div>"
      : "<p>No cashbook booking is assigned to this event.</p>") +
    "</section>"
  );
}

// The result of an event's settlement sheet. An administrator records it for a
// closed event settled outside BONFIRE, with no bookings of its own and none
// assigned; it is then the event's one result.
// Where an event cannot take the result of its settlement sheet yet, the panel
// says why, so the way to it is visible in an open year too.
export function sheetUnavailable(reason) {
  if (!reason) return "";
  return (
    '<section class="sheet-result"><div class="panel-head"><h2>Result according to the settlement sheet</h2></div>' +
    '<p class="muted">For an event settled outside BONFIRE.</p><p class="muted">' +
    esc(reason) +
    "</p>" +
    (reason === "Only a closed event takes the result of a settlement sheet."
      ? '<p class="muted">An event without wallets and without bookings of its own closes without counts. An administrator then records the result.</p>'
      : "") +
    "</section>"
  );
}
export function sheetPanel(documented, may) {
  if (!documented && !may) return "";
  const head =
    '<section class="sheet-result"><div class="panel-head"><h2>Result according to the settlement sheet</h2>' +
    (may
      ? '<div class="actions"><button type="button" class="secondary" aria-haspopup="dialog" data-sheet-result>' +
        (documented ? "Edit" : "Record result") +
        "</button>" +
        (documented
          ? '<button type="button" class="secondary" aria-haspopup="dialog" data-sheet-remove>Remove</button>'
          : "") +
        "</div>"
      : "") +
    "</div>";
  if (!documented)
    return (
      head +
      "<p class=\"muted\">For an event settled outside BONFIRE: the income and expenses its settlement sheet states become this event's result. No cashbook booking is assigned to it then.</p></section>"
    );
  const total = assignedSummary(sheetRows(documented));
  return (
    head +
    '<p class="muted">Source: ' +
    own(documented.Source) +
    "</p>" +
    '<div class="list"><table><tbody>' +
    '<tr><th scope="row">Income</th><td class="num">' +
    eur(total.receipts) +
    "</td></tr>" +
    '<tr><th scope="row">Expenses</th><td class="num">' +
    eur(total.costs) +
    "</td></tr>" +
    '</tbody><tfoot><tr><th scope="row">Result</th><td class="num' +
    (total.result < 0 ? " negative" : "") +
    '">' +
    eur(total.result) +
    "</td></tr></tfoot></table></div></section>"
  );
}

// The dialog's fields. The bookings are listed by bindAssignmentChoices.
export function assignmentFields() {
  return (
    '<label class="search">Journal number, description, date or reference<input type="search" name="bookingSearch" maxlength="160"></label>' +
    '<label><input type="checkbox" name="unassignedOnly" checked> Only bookings without an event</label>' +
    '<div class="assign-list" data-booking-list role="group" aria-label="Cashbook bookings"></div>' +
    '<div class="actions"><button type="button" class="secondary" data-booking-prev>Previous bookings</button>' +
    '<button type="button" class="secondary" data-booking-next>More bookings</button></div>' +
    '<p data-booking-sum aria-live="polite"></p>'
  );
}

function choice(b, event, selected) {
  const here = b.Event === event;
  const elsewhere = b.Event && !here;
  return (
    '<label class="assign-row"><input type="checkbox" value="' +
    esc(b.ID) +
    '"' +
    (here ? " disabled checked" : selected.has(b.ID) ? " checked" : "") +
    "><span>" +
    dat(b.Date) +
    (journalNumber(b) ? " · No. " + esc(journalNumber(b)) : "") +
    " · " +
    esc(types[b.Kind] || b.Kind) +
    " · " +
    describe(b) +
    '</span><span class="num">' +
    eur(signed(b)) +
    "</span>" +
    (here
      ? "<small>Already assigned to this event</small>"
      : elsewhere
        ? '<small class="warning">' +
          (b.EventName ? "Assigned to " + own(b.EventName) : "Assigned to another event") +
          " · ticking it moves the booking here</small>"
        : "") +
    "</label>"
  );
}

// The most bookings one request assigns, as the server enforces it.
export const maxAssigned = 500;

// Lists a page of bookings and keeps what was ticked across searches and
// pages, with the revision each booking and its assignment had when shown.
export function bindAssignmentChoices(form, event, initial, fetchPage) {
  const host = form.querySelector("[data-booking-list]");
  const status = form.querySelector("[data-booking-sum]");
  const previous = form.querySelector("[data-booking-prev]");
  const next = form.querySelector("[data-booking-next]");
  const search = form.elements.bookingSearch;
  const open = form.elements.unassignedOnly;
  form.selected = new Map();
  let shown = [],
    position = 0,
    generation = 0;
  const fresh = () => (form.request = crypto.randomUUID());
  function summarize() {
    const picked = [...form.selected.values()];
    if (!picked.length) {
      status.textContent = shown.length ? "Tick the bookings that belong to this event." : "No matching cashbook booking.";
      return;
    }
    const total = assignedSummary(
      assignedRows(picked.map((p) => p.booking)),
    );
    const moving = picked.filter((p) => p.booking.Event).length;
    status.textContent =
      picked.length +
      (picked.length === 1 ? " booking selected" : " bookings selected") +
      " · Income " +
      eur(total.receipts) +
      " · Expenses " +
      eur(total.costs) +
      (moving ? " · " + moving + " of them move from another event" : "");
  }
  function display(page) {
    shown = page.bookings || [];
    // A booking ticked earlier may have changed since. One now assigned to this
    // event leaves the selection; any other keeps its tick as it is now, so the
    // request names the revisions the server holds.
    let changed = false;
    for (const b of shown) {
      const picked = form.selected.get(b.ID);
      if (!picked) continue;
      if (b.Event === event) form.selected.delete(b.ID);
      else if (picked.target.SourceRevision !== b.SourceRevision || picked.target.Revision !== b.Revision)
        form.selected.set(b.ID, {
          booking: b,
          target: { ID: b.ID, SourceRevision: b.SourceRevision, Revision: b.Revision },
        });
      else continue;
      changed = true;
    }
    if (changed) fresh();
    host.innerHTML = shown.map((b) => choice(b, event, form.selected)).join("");
    previous.hidden = position === 0;
    next.hidden = !page.more;
    summarize();
  }
  async function load(page) {
    const serial = ++generation;
    previous.disabled = next.disabled = true;
    try {
      const result = await fetchPage(search.value.trim(), open.checked, page);
      if (!form.isConnected || serial !== generation) return;
      position = page;
      display(result);
    } catch {
      if (form.isConnected && serial === generation) {
        position = 0;
        display({ bookings: [] });
        status.textContent = "Search failed. Change the search to retry.";
      }
    } finally {
      if (serial === generation) previous.disabled = next.disabled = false;
    }
  }
  host.addEventListener("change", (e) => {
    const b = shown.find((item) => item.ID === e.target.value);
    if (!b) return;
    if (e.target.checked && form.selected.size >= maxAssigned) {
      // The server takes at most this many in one request; unticking stays free.
      e.target.checked = false;
      status.textContent = "Up to 500 bookings can be assigned at a time. Assign these first, then select the rest.";
      return;
    }
    if (e.target.checked)
      form.selected.set(b.ID, {
        booking: b,
        target: { ID: b.ID, SourceRevision: b.SourceRevision, Revision: b.Revision },
      });
    else form.selected.delete(b.ID);
    fresh();
    summarize();
  });
  form.elements.reason.addEventListener("input", fresh);
  // Enter in the search field searches; it does not assign.
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
  search.addEventListener("input", () => load(0));
  open.addEventListener("change", () => load(0));
  previous.onclick = () => load(position - 1);
  next.onclick = () => load(position + 1);
  fresh();
  display(initial);
}
