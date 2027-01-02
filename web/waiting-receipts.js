// Receipts photographed now and booked later. The sheet here collects them:
// each goes to the server at once (receipt-outbox.js) and waits there until
// someone books it, on this device or another. Without a network it stays on
// the device until it can go. They are booked in the usual form, which the
// page opens beside each of them (bookReceipt in app.js).
import { clockTime, eur } from "./domain.js";
import { verbatim } from "./i18n.js";
import { unreachable } from "./reach.js";
import { cropReceipt } from "./receipt-crop.js";
import { countWaiting, giveNote } from "./receipt-outbox.js";
import { matchText } from "./receipt-match.js";
import { getReady } from "./receipt-photo.js";
import { cameTask } from "./receipt-request.js";
import { esc, icon, own } from "./workplace.js";

/** @typedef {import("./receipt-outbox.js").Collected} Collected */

const types = ".pdf,.jpg,.jpeg,.png,application/pdf,image/*";
export const waitingText = (n) => (n === 1 ? "1 receipt is waiting for its booking" : n + " receipts are waiting for their booking");
// What the overview says of them, a title and a note. read: of how many the code gave day and amount.
export const waitingTask = (n, read) =>
  !n ? null
  : [waitingText(n), !read ? "Day and amount are still to be entered" : read < n ? "Day and amount are read already on " + read + " of them" : "Day and amount are read already"];
// Said before a workspace is closed. came: how many receipts asked for its bookings are there and not accepted.
export const waitingReceiptsNote = (n, came = 0) =>
  (n ? '<p class="unpaid-bills"><strong>' + esc(waitingText(n)) + "</strong><br>A closed workspace takes no bookings: book first what belongs here.</p>" : "") +
  (came ? '<p class="unpaid-bills"><strong>' + esc(cameTask(came)[0]) + "</strong><br>A closed workspace takes no receipts: accept first what belongs here.</p>" : "");
// What the texts call the device in hand.
const device = () => (matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600 ? "phone" : "device");
// What the overview says of those only this device has so far.
export const stuckText = (n) => (n === 1 ? "1 is still on this " : n + " are still on this ") + device();
// And of those that have gone out by themselves.
export const sentText = (n) => (n === 1 ? "1 receipt that was still on this " + device() + " is saved now." : n + " receipts that were still on this " + device() + " are saved now.");
// Asked before a sign-out, which leaves nothing of the account on the device.
export const signOutQuestion = (n) => ({
  title: n === 1 ? "Sign out and delete 1 receipt?" : "Sign out and delete " + n + " receipts?",
  body: n === 1 ? "<p>It could not be sent yet and is only on this " + device() + ". Signing out deletes it.</p>"
    : "<p>They could not be sent yet and are only on this " + device() + ". Signing out deletes them.</p>",
  act: "Sign out and delete",
});
// And where the device did not let go of all of them.
export const signOutLeaves = () => ({
  title: "Sign out and leave receipts here?",
  body: "<p>Not every receipt could be deleted from this " + device() + ". BONFIRE shows them to no other account, but they stay here until the data of this website is cleared in the browser.</p>",
  act: "Sign out anyway",
});
// When a receipt was taken, on the clock the pages use.
function takenAt(moment) {
  const said = clockTime(moment), day = said.slice(0, 10);
  return day === clockTime(new Date()).slice(0, 10) ? "today" + said.slice(10) : said;
}
// What a receipt's code says, above its note: the amount, and when the till printed it, on that till's clock.
function fromCode({ Printed, Amount }) {
  const [day, time] = (Printed || "").split("T");
  return [Amount && "<strong>" + eur(Amount) + "</strong>", time && "<span>" + esc(day.split("-").reverse().join("/") + ", " + time) + "</span>"].filter(Boolean).join(" · ");
}
// Who took the receipt and when, below its booking's form.
export const takenLine = ({ By, At, Preview, Note }) =>
  '<p class="hint muted taken-line">' + esc((Preview ? "Photographed by " : "Added by ") + verbatim(By) + " on " + clockTime(At)) +
  (Note ? " · <span>Note</span>: " + own(Note) : "") + "</p>";

// The sheet below its title.
export const collectFrame =
  '<div class="note collected">' + icon("CircleCheck") + '<div><p role="status"></p><button type="button" class="text-button" data-collect="reload" hidden>Try again</button></div></div><ol class="collected-list"></ol>' +
  '<label class="file-button take-photo">' + icon("Camera") + '<span>Photograph a receipt</span><input type="file" data-collect="photo" accept="image/*" capture="environment"></label>' +
  '<div class="actions collect-ways"><label class="file-button choose-files">Choose files<input type="file" data-collect="files" accept="' + types + '" multiple></label>' +
  '<button type="button" class="secondary book-collected" data-collect="book">Book receipts</button><button type="button" class="secondary" data-act="cancel">Done</button></div>' +
  '<p class="hint muted">Each photo or file is a receipt of its own. Photos are saved without the place they were taken.</p>';

// Takes over what the server had of a receipt of the sheet when it was asked. A
// note typed here goes there still, and one that got there since is the newer
// one; where neither was, the one there may be another account's.
function takeOver(x, r, asked) {
  const noted = x.notedAt > asked ? x.noted : r.Note;
  if (x.Note === x.noted) giveNote(x, noted);
  Object.assign(x, { ...r, Note: x.Note, noted, kept: true, why: "", file: null, File: null });
}
function newRow(x) {
  const row = document.createElement("li");
  row.dataset.collected = x.ID;
  row.innerHTML = '<span class="collected-picture">' + icon("FileText") + '</span><div class="collected-text"><p><strong></strong> <small></small></p><p class="collected-code" hidden></p>' +
    '<div class="receipt-match" tabindex="-1" hidden></div>' +
    '<input class="collected-note" maxlength="200" autocomplete="off" placeholder="Add a note"><p class="collected-why" role="alert"></p></div>' +
    '<details class="menu row-menu"><summary class="secondary">' + icon("Ellipsis") + '</summary><div class="menu-items">' +
    '<button type="button" class="secondary" data-collect="one">Book now</button><button type="button" class="secondary" data-collect="noting">Add a note</button>' +
    '<button type="button" class="secondary" data-collect="remove">Remove</button></div></details>';
  row.querySelector("input").value = x.Note;
  return row;
}
// Why the ones left here are, below the last of them: it is the same for all.
const staying = (n, locked) =>
  "<span>" + (!navigator.onLine ? "No network right now." : locked ? "The books can only be read right now." : "BONFIRE is not answering right now.") + "</span> <span>" +
  (n === 1 ? "The receipt stays on this " + device() + ", even if you close BONFIRE. It is sent by itself as soon as BONFIRE is open with a network."
    : "The receipts stay on this " + device() + ", even if you close BONFIRE. They are sent by themselves as soon as BONFIRE is open with a network.") + "</span>";
// What stands below a receipt's note: what refused it, or what became of it without a network.
function remark(x, below) {
  const again = ' <button type="button" class="text-button" data-collect="again">Try again</button>';
  if (x.why) return ["refused", "<span>" + esc(x.why) + "</span>" + (x.final ? "" : again)];
  if (x.kept) return x.late ? ["sent", icon("Check") + "<span>Was without a network, now sent.</span>"] : ["", ""];
  if (x.tried && !x.held) return ["refused", "<span>" + unreachable + "</span>" + again];
  return ["", x.tried ? below : ""];
}
// The booking it fits stands in the place of a note nobody has typed.
function paintFit(x, fit) {
  const part = (name) => x.row.querySelector(name), box = part(".receipt-match"), note = part("input"), shown = x.given || x.giving || fit;
  const missed = x.missed ? '<p class="match-missed" role="alert">' + esc(x.missed) + "</p>" : "";
  // Why it was refused is said also where the booking is gone since; without an answer it may be there by now.
  const says = !shown ? (x.missed === unreachable ? "" : missed) : matchText(shown, !!x.given) + (x.given ? "" :
    '<button type="button" data-collect="attach"' + (x.giving ? " disabled>Attaching…" : ">Attach receipt") + "</button>") + missed;
  if ((box.dataset.said || "") !== says) box.innerHTML = box.dataset.said = says;
  box.hidden = !says;
  note.hidden = !!x.given || (!!shown && !x.Note && !note.value && !x.noting && document.activeElement !== note);
  part('[data-collect="noting"]').hidden = !note.hidden;
  part("details").hidden = !!x.given || !!x.giving;
}
// Its place in the list may change; what is typed into the row stays.
function paintRow(x, i, below, fit) {
  const row = (x.row ??= newRow(x)), part = (name) => row.querySelector(name), name = "Receipt " + (i + 1), [kind, says] = remark(x, below), why = part(".collected-why");
  if (part("strong").textContent !== name) {
    part("strong").textContent = name;
    part("input").setAttribute("aria-label", "Note on receipt " + (i + 1));
    part("summary").setAttribute("aria-label", "More for receipt " + (i + 1));
  }
  // Cut out of its photo, a receipt has another picture.
  if (x.Preview && !part("img")?.src.endsWith("," + x.Preview)) part(".collected-picture").innerHTML = '<img alt="" src="data:image/jpeg;base64,' + esc(x.Preview) + '">';
  part("small").innerHTML = x.kept ? esc(takenAt(x.At)) + (x.Own ? "" : " · " + own(x.By))
    : !x.late && !x.tried && !x.why ? "is being saved…"
    : x.held ? icon("Smartphone") + "<span>on this " + device() + "</span>" : "not saved yet";
  const code = part(".collected-code"), printed = fromCode(x);
  if (code.dataset.said !== printed) code.innerHTML = code.dataset.said = printed;
  code.hidden = !printed;
  part('[data-collect="one"]').hidden = !x.kept || !!x.gone;
  paintFit(x, fit);
  // Read out only when it says something else.
  if (why.dataset.said !== says) why.innerHTML = why.dataset.said = says;
  why.dataset.kind = kind;
}
// What is still to come once a receipt is saved, by what the codes say. coded: how many have day and amount from theirs.
const toCome = (kept, coded) =>
  !coded ? "Already saved. Text and amount follow later, on the computer too."
  : coded < kept ? "Already saved. What is still missing follows later, on the computer too."
  : "Already saved. Day and amount are from the code on the receipt, the text follows later, on the computer too.";
// What the sheet says about all of them. stuck: those only this device has.
function summary({ loading, failed, kept, coded, stuck }) {
  if (loading) return "<strong>Loading…</strong>";
  const [title, more] = failed ? ["The receipts saved so far cannot be shown.", failed]
    : stuck ? [waitingText(kept + stuck), ""]
    : kept ? [waitingText(kept), toCome(kept, coded)]
    : ["No receipt is waiting", "Each photo is saved at once. With the square code of a till receipt in the photo, day and amount are filled in by themselves. The text follows later, on the computer too."];
  return "<strong>" + esc(title) + "</strong><br>" + (more ? "<span>" + esc(more) + "</span>" : "") +
    (stuck ? (kept ? "<span>" + (kept === 1 ? "1 is saved," : kept + " are saved,") + "</span> " : more && " ") + "<span>" + stuckText(stuck) + "</span>." : "");
}

// The account whose sheet was open when its sign-in ended: with something unsent it opens again after the next one.
let interrupted = "";
export const sheetWaits = (box) => interrupted === box.user && box.unsent();
export function sheetToReopen(box) {
  const reopens = sheetWaits(box);
  interrupted = "";
  return reopens;
}

/**
 * Collects receipts in an open dialog that holds the frame, until it is closed.
 * @param {HTMLDialogElement} dialog
 * @param {{ box: ReturnType<typeof import("./receipt-outbox.js").receiptOutbox>, api: (path: string, body?: object) => Promise<any>, signedIn: () => boolean,
 *   ask: (title: string, body: string, act: string) => Promise<boolean>, book: (id?: string) => void, leave: () => void,
 *   fits: (receipts: Collected[]) => Map<string, import("./receipt-match.js").Fit>, booked: (receipts: Collected[]) => Map<string, import("./receipt-match.js").Fit>,
 *   attach: (id: string, booking: string, mine: () => boolean) => Promise<void> }} page
 *   book: books them, from the one given. leave: closes the dialog. fits: the bookings they belong to, by the receipt's ID. booked: those they are at already. attach: gives one to its booking
 */
export function collectReceipts(dialog, { box, api, signedIn, ask, book, leave, fits, booked, attach }) {
  const { list } = box, removed = new Set(), over = new AbortController(), part = (name) => dialog.querySelector(name);
  let loading = true, failed = "", fitting = new Map();
  const paint = () => {
    // The dialog is emptied a moment before it says that it has closed.
    if (!part(".collected-list")) return;
    const shown = list.filter((x) => !x.removed), here = shown.filter((x) => !x.kept && x.held && (x.tried || x.why)), silent = here.filter((x) => !x.why);
    // One whose note is on its way is looked at once that has its answer, which may say that it waits no longer.
    const known = booked(shown.filter((x) => x.kept && !x.given && !x.removing && !x.busy));
    for (const x of shown) if (known.has(x.ID)) box.found(x, known.get(x.ID));
    const there = shown.filter((x) => x.kept && !x.gone), now = countWaiting(there), { waiting: kept, read: coded } = now;
    fitting = fits(there);
    // The same receipt photographed twice: once one of them is on its way, the booking is no longer offered to the other.
    for (const [id, { row }] of fitting) if (there.some((x) => x.ID !== id && x.giving?.row.ID === row.ID)) fitting.delete(id);
    shown.forEach((x, i) => paintRow(x, i, x === silent.at(-1) ? staying(silent.length, box.locked) : "", fitting.get(x.ID)));
    const rows = part(".collected-list"), says = part(".collected p"), said = summary({ loading, failed, kept, coded, stuck: here.length });
    if (rows.children.length !== shown.length || shown.some((x, i) => rows.children[i] !== x.row)) rows.replaceChildren(...shown.map((x) => x.row));
    if (says.dataset.said !== said) says.innerHTML = says.dataset.said = said;
    part('[data-collect="reload"]').hidden = !failed;
    part(".take-photo span").textContent = shown.length ? "Photograph the next receipt" : "Photograph a receipt";
    part(".book-collected").hidden = !kept;
    part(".collect-ways [data-act]").textContent = box.waits() ? "Saving…" : "Done";
    if (!loading && !failed) box.tell(now);
  };
  Object.assign(box, { paint, shown: true, crop: (photo, wanted) => cropReceipt(photo, dialog, { act: "Crop and save", wanted: () => !over.signal.aborted && wanted() }) });
  getReady();
  over.signal.addEventListener("abort", () => {
    if (!signedIn()) interrupted = box.user;
    // Another sheet may be open by now.
    if (box.paint === paint) box.close();
  });
  const add = (files) => {
    box.add(files);
    // The new line, and below it the button for the next one.
    part(".collect-ways").scrollIntoView({ block: "nearest" });
  };
  const load = async () => {
    [loading, failed] = [true, ""];
    paint();
    try {
      const asked = performance.now(), stored = await api("waiting-receipts"), here = new Map(list.map((x) => [x.ID, x]));
      // Left meanwhile.
      if (over.signal.aborted) return;
      // One whose answer was lost turns out to be there.
      for (const r of stored) if (here.has(r.ID)) takeOver(here.get(r.ID), r, asked);
      list.unshift(...stored.filter(({ ID }) => !here.has(ID) && !removed.has(ID)).map((r) => ({ ...r, noted: r.Note, kept: true, late: box.sentLate.has(r.ID) })));
    } catch (e) {
      if (e.status === 401 || over.signal.aborted) return;
      failed = e.message;
    }
    loading = false;
    paint();
    void box.work();
  };
  // Leaves the sheet once nothing is on this page alone, or without the rest where that is meant. all: what is on its way arrives first.
  const go = async (next, all = false) => {
    const end = () => {
      over.abort();
      next();
    };
    if (!box.awaited(all).length) return end();
    if (box.wait(end, all)) return;
    const n = box.lost().length;
    // Who would rather not lose them leaves once they are saved.
    if (n && !(await ask(n === 1 ? "Leave without saving 1 receipt?" : "Leave without saving " + n + " receipts?",
      "<p>What the server has not confirmed yet is only on this page and is lost then.</p>", "Leave without saving"))) return void box.wait(end, all);
    box.giveUp();
    end();
  };
  const doing = {
    reload: load,
    book: () => go(() => book(), true),
    one: (x) => go(() => book(x.ID), true),
    again: (x) => box.again(x),
    async attach(x) {
      if (!fitting.has(x.ID) || x.giving) return;
      await box.give(x, fitting.get(x.ID), attach);
      // The button was gone meanwhile. Whoever is at something else by now stays there; otherwise what has become of it is read out.
      if (dialog.querySelector(":focus")) return;
      ['[data-collect="attach"]', ".receipt-match:not([hidden])", "summary"].map((part) => x.row.querySelector(part)).find(Boolean)?.focus({ preventScroll: true });
    },
    noting(x) {
      x.noting = true;
      paint();
      x.row.querySelector("input").focus();
    },
    async remove(x) {
      if (!(await ask("Remove this receipt?", "<p>The photo or file is deleted and cannot be brought back.</p>", "Remove receipt"))) return;
      const at = list.filter((one) => !one.removed).indexOf(x);
      try {
        await box.remove(x);
        // A list asked for before may still name it.
        removed.add(x.ID);
      } catch (e) {
        // Its menu removes it again; "Try again" would save it.
        if (e.status !== 401) Object.assign(x, { why: e.message, final: true });
        return paint();
      }
      // Left meanwhile, the dialog may show something else. Asked for twice while the server was slow, it was gone before.
      if (over.signal.aborted || at < 0) return;
      paint();
      const left = list.filter((one) => !one.removed);
      (left[Math.min(at, left.length - 1)]?.row.querySelector("summary") || part('[data-act="cancel"]')).focus();
    },
  };
  bindSheet(dialog, over, { add, doing, leave: () => go(leave), open: () => box.awaited(false).length > 0, noted: (x, text) => void box.note(x, text), find: (id) => list.find((x) => x.ID === id) });
  void load();
}

// What is pressed, chosen, typed and pasted in the sheet, until over ends it.
function bindSheet(dialog, over, { add, doing, leave, open, noted, find }) {
  const ways = { signal: over.signal }, of = (target) => find(target.closest("[data-collected]")?.dataset.collected);
  dialog.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-collect]");
    if (!b || e.detail > 1) return;
    b.closest("details")?.removeAttribute("open");
    void doing[b.dataset.collect](of(b));
  }, ways);
  dialog.addEventListener("change", (e) => {
    if (e.target.matches("input[data-collect]")) {
      const files = [...e.target.files];
      // Emptied, so the same file can be chosen again.
      e.target.value = "";
      add(files);
    } else if (e.target.matches(".collected-note")) {
      noted(of(e.target), e.target.value.trim());
    }
  }, ways);
  // Enter ends the note, which saves it.
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing && e.target.matches(".collected-note")) e.target.blur();
  }, ways);
  dialog.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length || e.clipboardData.types.includes("text/plain")) return;
    e.preventDefault();
    add(files);
  }, ways);
  const guard = (e) => {
    if (e.type === "click" ? !e.target.closest('[data-act="cancel"]') : e.target !== dialog) return;
    // A note still being typed counts as well.
    if (document.activeElement?.matches(".collected-note")) document.activeElement.blur();
    if (!open()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // The second click of a double click is no change of mind.
    if (!(e.detail > 1)) void leave();
  };
  dialog.addEventListener("cancel", guard, { ...ways, capture: true });
  dialog.addEventListener("click", guard, { ...ways, capture: true });
  // The event of an earlier closing can still arrive once this sheet is open.
  dialog.addEventListener("close", () => dialog.open || over.abort(), ways);
}
