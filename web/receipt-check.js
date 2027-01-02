// Checking the books: the bookings of a list one after the other, each beside
// its receipts, marked as checked with one key or noted with a query. Who
// may read the books may check them. The marks belong to one account, stay in
// this browser and change nothing in the books. An auditor's query goes to who
// keeps the books (booking-questions.js), and its answer comes up again here.
import { bookingFacts, bookingHead } from "./booking-detail.js";
import { reportable } from "./booking-rows.js";
import { byName } from "./domain.js";
import { fileAvailable } from "./evidence.js";
import { unframed } from "./i18n.js";
import { receiptPlace, shelf } from "./receipt-view.js";
import { dat, described, describedText, esc, flowAmount, own } from "./workplace.js";

// Gives for a booking the files that document it: its own receipts and issued
// originals, then those of the invoice or receivable it settles.
export function evidenceOf(entries) {
  const held = new Map();
  for (const r of entries)
    if (r.Data.Reference && (r.Kind === "attachment" || r.Kind === "original"))
      held.set(r.Data.Reference, [...(held.get(r.Data.Reference) || []), r]);
  for (const files of held.values()) files.sort((a, b) => byName(a.Data.Filename || a.Data.Label, b.Data.Filename || b.Data.Label));
  return ({ ID, Kind, Data }) =>
    [ID, Data.Fields?.bill, Kind === "payment" ? Data.Reference : ""].flatMap((booking) =>
      (held.get(booking) || []).map((file) => ({ file, booking })));
}
// What was looked at: a mark holds for this version of the booking, its files
// and what stands in for its receipt, and for no later one. A receipt whose
// file is still to come gets it without a new version.
const pending = ({ Kind, Data }) => Kind === "attachment" && !fileAvailable(Data);
export const stampOf = (row, evidence) =>
  [row.Revision, ...evidence.map(({ file }) => file.ID + ":" + file.Revision + (pending(file) ? "?" : "")), ...(row.Own ? [row.Own.Proof + "@" + row.Own.At] : [])].join(" ");

/** @typedef {{ stamp: string, query?: string }} Mark a booking looked at: checked, or with what is unclear about it */
/** @param {Mark | undefined} mark @param {string} stamp @returns {"open" | "query" | "checked" | "changed"} */
export const stateOf = (mark, stamp) => (!mark ? "open" : mark.query ? "query" : mark.stamp === stamp ? "checked" : "changed");

// How many bookings up to a day an account looked at beside their receipts,
// and how many of them it noted with a query.
export function lookedAt(entries, marks, until) {
  const evidence = evidenceOf(entries);
  const states = entries.filter((r) => reportable(r) && r.Data.Date <= until).map((r) => stateOf(marks.get(r.ID), stampOf(r, evidence(r))));
  const queries = states.filter((state) => state === "query").length;
  return { queries, compared: queries + states.filter((state) => state === "checked").length };
}

const longest = 1000;
const storeKey = (user, event) => "bonfire-checked:" + user + ":" + event;
/** @returns {Map<string, Mark>} the marks an account left in this browser for a workspace, by booking */
export function keptMarks(user, event) {
  let kept = null;
  try {
    kept = JSON.parse(localStorage.getItem(storeKey(user, event)));
  } catch {
    // Unreadable, or a browser that keeps nothing: nothing is marked.
  }
  const marks = kept && typeof kept === "object" && !Array.isArray(kept) ? Object.entries(kept) : [];
  return new Map(marks
    .filter(([, mark]) => Array.isArray(mark) && mark.every((part) => typeof part === "string"))
    .map(([id, [stamp = "", query = ""]]) => [id, { stamp, ...(query ? { query: query.slice(0, longest) } : {}) }]));
}
// Whether the browser took them.
export function keepMarks(user, event, marks) {
  try {
    if (marks.size) localStorage.setItem(storeKey(user, event), JSON.stringify(Object.fromEntries([...marks].map(([id, { stamp, query }]) => [id, query ? [stamp, query] : [stamp]]))));
    else localStorage.removeItem(storeKey(user, event));
    return true;
  } catch {
    return false;
  }
}

// An account's marks for a workspace, as they are and as this browser keeps them.
function markBook(user, event) {
  const marks = keptMarks(user, event), unsaved = new Set();
  return {
    marks,
    // Only what changed is written, so a second tab keeps what was marked there.
    // What the browser did not take goes along with the next mark.
    save(...ids) {
      for (const id of ids) unsaved.add(id);
      const all = keptMarks(user, event);
      for (const id of unsaved) if (marks.has(id)) all.set(id, marks.get(id)); else all.delete(id);
      if (keepMarks(user, event, all)) unsaved.clear();
    },
    kept: () => !unsaved.size,
  };
}

const act = (what, text, look = "secondary") => '<button type="button" class="' + look + '" data-check="' + what + '">' + text + "</button>";
const chip = (look, text) => '<p class="st ' + look + '">' + text + "</p>";

// What the dialog holds below its title.
export const checkFrame =
  '<div class="check-body"><div class="check-booking" aria-live="polite"></div><div class="check-evidence"><div class="check-files"></div><div class="receipt-pages"></div></div><div class="check-facts"></div><div class="check-end" aria-live="polite" hidden></div></div>' +
  '<div class="check-keys"><button type="button" class="secondary" data-check="back" aria-label="Previous booking"><span aria-hidden="true">‹</span> <span class="check-word">Previous</span></button>' +
  '<p class="check-hint" aria-hidden="true">Keys: ← → to browse, Enter marks as checked</p>' +
  '<button type="button" class="secondary" data-check="on" aria-label="Next booking"><span class="check-word">Next</span> <span aria-hidden="true">›</span></button>' +
  '<button type="button" data-check="done"></button></div>';

// The page after the last booking: what is left to do, and what is unclear.
// queries: the bookings with one, each with its journal number. audits: for an
// auditor, whose queries are sent.
function endPage({ checked, queries, open, left, kept, audits }) {
  const asked = queries.length, unsent = audits ? queries.filter(({ query }) => query).length : 0;
  return "<h3>" + (open ? (open === 1 ? "1 booking is not checked yet" : open + " bookings are not checked yet") : asked ? "All bookings looked at" : "All bookings are checked") + "</h3>" +
    (open ? '<div class="actions">' + act("first", "Go to the first of them", "") + "</div>" : "") +
    (asked ? '<h3>Queries</h3><ul class="check-queries">' + queries.map(({ row, number, query, sent }) =>
      '<li><p><button type="button" class="text-button" data-check-show="' + esc(row.ID) + '">' + esc("No. " + number) + "</button> · " + esc(dat(row.Data.Date)) + " · " + described(row) + " · " + esc(flowAmount(row)) + "</p>" +
      (sent ? '<p class="check-query" translate="no">' + esc(sent) + '</p><p class="muted">Sent to the cashier</p>' : "") +
      (query ? '<p class="check-query" translate="no">' + esc(query) + "</p>" + (audits ? '<p class="muted">Not sent to the cashier yet</p>' : "") : "") + "</li>").join("") + '</ul><div class="actions">' +
      (unsent ? act("send", unsent === 1 ? "Send 1 query" : "Send " + unsent + " queries", "") : "") + act("copy", "Copy queries") + '</div><p class="rows-done" role="status"></p>' : "") +
    (left ? '<p class="muted">Not part of the check, being neither income nor expense: ' + (left === 1 ? "1 entry" : left + " entries") + "</p>" : "") +
    '<p class="muted">' + (kept ? "Only you see these marks, in this browser. They change nothing in the books." : "This browser keeps no data for BONFIRE: the marks last until this window is closed.") + "</p>" +
    (checked || asked ? '<div class="actions">' + act("forget", "Remove all marks") + "</div>" : "");
}

// The queries as text for a message, each on a line of its own.
// wording: a text in the language of the interface.
export const queryText = (queries, wording) =>
  unframed(queries.map(({ row, number, query, sent = "" }) =>
    [wording("No. " + number), wording(dat(row.Data.Date)), wording(describedText(row)), flowAmount(row)].join(" · ") + ": " + (sent + " " + query).replace(/\s+/g, " ").trim()).join("\r\n"));

async function copyQueries(asked, wording, said) {
  try {
    await navigator.clipboard.writeText(queryText(asked, wording));
    said.textContent = asked.length === 1 ? "1 query copied" : asked.length + " queries copied";
  } catch {
    said.textContent = "This browser did not let BONFIRE copy. Mark the list and copy it yourself.";
  }
}

// The receipts of one booking after the other: its files by name above the
// one on show. row and next: the booking, and the one after it. stated: gives
// what stands in for the receipt of a booking without one.
function evidencePlace(dialog, evidence, load, stated) {
  const names = dialog.querySelector(".check-files"), place = receiptPlace(dialog.querySelector(".receipt-pages")), files = shelf(load, (one) => one.file.ID);
  // An original with donor data comes without its file to who may not see them.
  const ready = ({ file }) => fileAvailable(file.Data);
  const missing = (one) => (!one ? "No receipt is attached to this booking." : one.file.Kind === "original" ? "This original holds donor data and is not shown here." : "File pending");
  const nameOf = ({ file }) => (file.Kind === "original" ? described(file) + " · " + esc(file.Data.Number) : own(file.Data.Filename || file.Data.Label));
  let turn = 0;
  return {
    async show(row, next, chosen = 0) {
      const all = evidence(row), one = all[chosen], ahead = next && evidence(next).find(ready), mine = ++turn;
      // The list of names stays where it was scrolled to when one of them is pressed.
      const top = chosen && names.firstElementChild.scrollTop;
      names.innerHTML = all.length > 1
        ? '<div role="group" aria-label="Supporting documents">' + all.map((other, i) => '<button type="button" class="secondary" data-file-turn="' + i + '" aria-pressed="' + (i === chosen) + '">' + nameOf(other) + "</button>").join("") + "</div>"
        : one ? "<p>" + nameOf(one) + "</p>" : "";
      if (top) names.firstElementChild.scrollTop = top;
      files.keepOnly(one, ahead);
      if (one && ready(one)) await place.show(files.take(one));
      else if (!one && row.Own) {
        place.clear();
        const shown = await stated(row).catch((error) => '<p class="check-none">' + esc(error.message) + "</p>");
        if (mine === turn) place.clear('<div class="check-own">' + shown + "</div>");
      }
      else place.clear('<p class="check-none">' + missing(one) + "</p>");
      if (ahead && mine === turn) files.take(ahead).catch(() => {});
    },
    clear() {
      turn++;
      files.keepOnly();
      place.clear();
    },
  };
}

// How far the check is, beside the title: gives the number checked back.
function progressBar(title, all) {
  title.insertAdjacentHTML("afterend", '<div class="check-progress"><div class="check-bar" aria-hidden="true"><span></span><span></span></div><p class="check-count"></p></div>');
  const [bar, count] = title.nextElementSibling.children, [green, amber] = bar.children;
  return (checked, asked) => {
    green.style.width = (checked / all) * 100 + "%";
    amber.style.width = (asked / all) * 100 + "%";
    count.innerHTML = "<strong>" + checked + " of " + all + " checked</strong>" +
      (asked ? ' · <button type="button" class="text-button" data-check="list">' + (asked === 1 ? "1 query" : asked + " queries") + "</button>" : "");
    return checked;
  };
}

// How each booking stands: by the account's marks and, for an auditor, by what
// was asked and answered as well.
function standing({ list, entries, event, user, numberOf, talk }) {
  const evidence = evidenceOf(entries), { marks, save, kept } = markBook(user, event.ID);
  const stamps = new Map(list.map((row) => [row.ID, stampOf(row, evidence(row))]));
  const last = (row) => (talk?.audits ? talk.of(row).at(-1) : undefined), draft = (row) => marks.get(row.ID)?.query || "";
  // An answer is something new to look at, and an open question is a query that waits for who keeps the books.
  const stamp = (row) => stamps.get(row.ID) + (last(row) ? " #" + last(row).ID : "");
  const sent = (row) => !!last(row) && !last(row).Answer && talk.of(row).some(({ Mine, Answer }) => Mine && !Answer);
  const state = (row) => (sent(row) ? "query" : stateOf(marks.get(row.ID), stamp(row)));
  // Whether the booking or its receipt changed since it was looked at, whatever was written about it.
  const changed = (row) => marks.has(row.ID) && marks.get(row.ID).stamp.split(" #")[0] !== stamps.get(row.ID);
  // Not looked at as it is now: a query waits too once its booking or receipt changed, also one that waits for its answer.
  const waiting = (row) => (sent(row) ? changed(row) : marks.get(row.ID)?.stamp !== stamp(row));
  const clear = (...ids) => {
    for (const id of ids) marks.delete(id);
    save(...ids);
  };
  // A booking that is gone takes its mark along.
  const here = new Set(entries.map((row) => row.ID)), gone = [...marks.keys()].filter((id) => !here.has(id));
  if (gone.length) clear(...gone);
  return {
    evidence, draft, sent, state, waiting, kept, clear,
    queries: () => list.filter((row) => state(row) === "query").map((row) => ({ row, number: numberOf.get(row.ID), query: draft(row), sent: sent(row) ? last(row).Text : "" })),
    // Looked at as it stands now, with what is unclear.
    mark(row, query) {
      marks.set(row.ID, query ? { stamp: stamp(row), query } : { stamp: stamp(row) });
      save(row.ID);
    },
    // What the page says of it, as markup, and what its main key does.
    says: (row) =>
      state(row) === "checked" ? chip("ok", "Checked") + act("undo", "Take back", "text-button")
      : last(row)?.Answer ? chip("warn", "Your question is answered")
      : changed(row) ? chip("warn", state(row) === "query" ? "Changed since your query" : "Changed since you checked it") : "",
    next: (row) => (draft(row) ? (talk?.audits ? "Send query and next" : "Note query and next") : sent(row) ? "Next" : "Checked and next"),
  };
}

// Leads through the bookings in an open dialog that holds the frame, until it
// is closed.
// list: the bookings, in the order of the list. left: how many of its entries
// are no bookings of money. entries: all of the workspace. numberOf: their
// journal numbers. facts: what a booking's facts take beside them. load: gives
// a file and its name. stated: gives what stands in for a receipt, as markup.
// talk: what an auditor asks about the bookings, where anybody does: audits for
// the auditor, of(row) the messages, show(host, row, again) shows them, with
// the form to answer for who keeps the books, and send(questions) gives the
// bookings back whose question was sent. ask: confirms a step.
export function checkReceipts(dialog, { list, left, entries, event, user, numberOf, facts, load, stated, talk, ask, wording }) {
  const stands = standing({ list, entries, event, user, numberOf, talk }), { evidence, draft, state, waiting, queries } = stands;
  const part = (name) => dialog.querySelector(name), key = (what) => part('.check-keys [data-check="' + what + '"]');
  const receipts = evidencePlace(dialog, evidence, load, stated), over = new AbortController();
  // list.length is the page after the last booking.
  let at = 0;
  const progress = progressBar(part("#entry-title"), list.length);
  const count = () => progress(list.filter((row) => state(row) === "checked").length, queries().length);
  const note = () => {
    part(".check-state").innerHTML = stands.says(list[at]);
    key("done").innerHTML = stands.next(list[at]) + ' <span aria-hidden="true">›</span>';
  };
  // What was asked about the booking, and how it stands.
  const thread = () => {
    const row = list[at], host = part(".booking-questions");
    if (talk?.of(row).length) talk.show(host, row, () => list[at] === row && thread());
    else host.replaceChildren();
    note();
  };
  // Sends the queries noted for bookings: they are looked at, as they stand now. What was typed meanwhile is the next query.
  const send = async (rows) => {
    const asked = new Map(rows.map((row) => [row, draft(row)])), gone = await talk.send([...asked]);
    const more = (row) => (draft(row) === asked.get(row) ? "" : draft(row)), all = gone.length === rows.length && !gone.some(more);
    for (const row of gone) stands.mark(row, more(row));
    count();
    return all;
  };
  const show = (to) => {
    at = to;
    const row = list[at], end = !row, checked = count();
    for (const name of [".check-booking", ".check-evidence", ".check-facts"]) part(name).hidden = end;
    part(".check-end").hidden = !end;
    key("back").disabled = !at;
    key("on").disabled = part(".check-hint").hidden = end;
    part(".check-body").scrollTop = 0;
    if (end) {
      receipts.clear();
      part(".check-end").innerHTML = endPage({ checked, queries: queries(), open: list.filter(waiting).length, left, kept: stands.kept(), audits: talk?.audits });
      key("done").textContent = "Close";
      return;
    }
    part(".check-booking").innerHTML = '<p class="muted">' + esc("Booking " + (at + 1) + " of " + list.length) + "</p>" + bookingHead(row);
    part(".check-facts").innerHTML = '<div class="check-state"></div>' + bookingFacts(row, entries, { number: numberOf.get(row.ID), stated: evidence(row).length ? row.Own : undefined, ...facts(row) }) +
      '<section class="booking-questions"></section><label>Query<textarea class="check-note" rows="3" maxlength="' + longest + '" placeholder="' + (talk?.audits ? "What is unclear? It goes to the cashier." : "What is unclear? It goes on the list at the end.") + '"></textarea></label>';
    part(".check-note").value = draft(row);
    part(".check-facts").scrollTop = 0;
    thread();
    void receipts.show(row, list[at + 1]);
  };
  const ahead = () => key("done").focus({ preventScroll: true });
  // By keyboard the same key works again; the mouse leaves Enter to the mark.
  const step = (to, byKey) => {
    show(to);
    const here = document.activeElement;
    if (!byKey || !dialog.contains(here) || here.disabled || here.closest("[hidden]")) ahead();
  };
  const doing = {
    back: (byKey) => step(at - 1, byKey),
    on: (byKey) => step(at + 1, byKey),
    list: () => step(list.length),
    first: () => step(list.findIndex(waiting)),
    async done(byKey) {
      const row = list[at];
      if (!row) return dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      if (talk?.audits && draft(row)) {
        const all = await send([row]);
        // Whoever went on meanwhile stays where they are, and so does who typed more.
        if (over.signal.aborted || list[at] !== row) return;
        if (!all) return thread();
      } else stands.mark(row, draft(row));
      step(at + 1, byKey);
    },
    async send() {
      await send(queries().filter(({ query }) => query).map(({ row }) => row));
      if (over.signal.aborted || list[at]) return;
      // Where only some of them got there, the others are still offered.
      show(at);
      (part('.check-end [data-check="send"]') || key("done")).focus({ preventScroll: true });
    },
    undo() {
      stands.clear(list[at].ID);
      count();
      note();
      ahead();
    },
    copy: () => copyQueries(queries(), wording, part(".check-end .rows-done")),
    async forget() {
      if (!(await ask("Remove all marks?", "<p>The marks and queries of this list are removed. The books stay as they are.</p>", "Remove marks"))) return;
      stands.clear(...list.map((row) => row.ID));
      step(0);
    },
  };
  const ways = { signal: over.signal };
  dialog.addEventListener("click", (e) => {
    const b = e.target.closest("[data-check], [data-check-show], [data-file-turn], .receipt-pages button");
    // The second half of a double click would mark a booking nobody has seen yet.
    if (!b || (b.dataset.check === "done" && e.detail > 1)) return;
    if (b.dataset.check) return void doing[b.dataset.check](!e.detail);
    if (b.dataset.checkShow) return step(list.findIndex((row) => row.ID === b.dataset.checkShow));
    if (b.dataset.fileTurn) {
      void receipts.show(list[at], list[at + 1], Number(b.dataset.fileTurn));
      part('[data-file-turn="' + b.dataset.fileTurn + '"]').focus({ preventScroll: true });
    }
    if (e.detail) ahead();
  }, ways);
  dialog.addEventListener("input", (e) => {
    if (!e.target.matches(".check-note")) return;
    const row = list[at], query = e.target.value.trim();
    if (query) stands.mark(row, query);
    else if (draft(row)) stands.clear(row.ID);
    count();
    note();
  }, ways);
  // After a click beside every button the page has the focus, not the dialog.
  document.addEventListener("keydown", (e) => dialog.contains(e.target) || (e.target === document.body && document.querySelectorAll("dialog[open]").length === 1) ? checkKey(e, { back: () => at && step(at - 1, true), on: () => at < list.length && step(at + 1, true), done: () => doing.done(true) }) : undefined, ways);
  dialog.addEventListener("close", () => {
    // The event of an earlier closing can still arrive once the check is open.
    if (dialog.open) return;
    over.abort();
    receipts.clear();
  }, ways);
  const first = list.findIndex(waiting);
  step(first < 0 ? list.length : first);
}
// The keys work wherever the focus is, but for what is being typed.
function checkKey(e, { back, on, done }) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || e.target.closest("textarea")) return;
  const area = e.target.closest(".pdf-page");
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    // An enlarged page moves by them.
    if (area && area.scrollWidth > area.clientWidth) return;
    e.preventDefault();
    (e.key === "ArrowLeft" ? back : on)();
  } else if (e.key === "Enter") {
    // Held down, it would mark one booking after the other. A button's own Enter presses it.
    if (!e.repeat && e.target.closest("button, a")) return;
    e.preventDefault();
    if (!e.repeat) done();
  }
}
