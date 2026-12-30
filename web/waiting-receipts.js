// Receipts photographed now and booked later. The sheet here collects them:
// each goes to the server at once and waits there until someone books it, on
// this device or another. They are booked in the usual form, which the page
// opens beside each of them (bookReceipt in app.js).
import { clockTime } from "./domain.js";
import { attachmentNameFits } from "./evidence.js";
import { b64 } from "./files.js";
import { verbatim } from "./i18n.js";
import { attachmentLimit, fitPhoto } from "./photo.js";
import { noAnswer, unreachable } from "./reach.js";
import { esc, icon, own } from "./workplace.js";

/**
 * A receipt in the sheet. What the server keeps of it has kept set; until then
 * its file is here only. Note: as typed, noted: as the server has it, notedAt: since when it is known there.
 * @typedef {{ ID: string, Note: string, noted: string, notedAt?: number, kept: boolean, By?: string, Own?: boolean, At: string, Preview?: string,
 *   file?: File | null, body?: { Name: string, File: string, Preview: string } | null, busy?: boolean, why?: string, final?: boolean, gone?: boolean, removing?: boolean, row?: HTMLElement }} Collected
 *   why: what kept it from being saved. final: no further try changes that. gone: booked or removed elsewhere meanwhile. removing: on its way out, and sent no more
 */

const types = ".pdf,.jpg,.jpeg,.png,application/pdf,image/*";
export const waitingText = (n) => (n === 1 ? "1 receipt is waiting for its booking" : n + " receipts are waiting for their booking");
// Said before a workspace is closed.
export const waitingReceiptsNote = (n) =>
  n ? '<p class="unpaid-bills"><strong>' + esc(waitingText(n)) + "</strong><br>A closed workspace takes no bookings: book first what belongs here.</p>" : "";
// When a receipt was taken, on the clock the pages use.
function takenAt(moment) {
  const said = clockTime(moment), day = said.slice(0, 10);
  return day === clockTime(new Date()).slice(0, 10) ? "today" + said.slice(10) : said;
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

// A small picture of a photo for the lists: its upper part, where a long till
// receipt names the shop. None for what the browser cannot draw.
async function smallPicture(file) {
  const bitmap = file.type.startsWith("image/") && (await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null));
  if (!bitmap) return "";
  const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 128 }), pen = canvas.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, 96, 128);
  const scale = Math.max(96 / bitmap.width, 128 / bitmap.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(bitmap, (96 - bitmap.width * scale) / 2, 0, bitmap.width * scale, bitmap.height * scale);
  bitmap.close();
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.7));
  return blob ? b64(blob) : "";
}
// What no further try changes: the file itself is not one to keep.
const refusal = (text) => Object.assign(Error(text), { final: true });
async function prepared(file) {
  const { file: fitted, change } = await fitPhoto(file);
  if (change === "unreadable") throw refusal("This photo cannot be read. Take it again or choose another file.");
  if (!fitted.size || fitted.size > attachmentLimit) throw refusal("Maximum file size is 4 MiB.");
  if (!attachmentNameFits(fitted.name)) throw refusal("The file name is too long (255 characters at most).");
  return { Name: fitted.name, File: await b64(fitted), Preview: await smallPicture(fitted) };
}

const settled = (x) => x.kept && x.Note === x.noted;
const unsettled = (list) => list.filter((x) => !settled(x));
// The receipts of the sheet, with the account they belong to. What the server
// has not confirmed yet outlasts a sign-in that ends meanwhile, but not a sign-out.
let collected = { user: "", list: /** @type {Collected[]} */ ([]) };
export const receiptsUnsent = (user) => collected.user === user && unsettled(collected.list).length > 0;
export const dropUnsentReceipts = () => void (collected = { user: "", list: [] });

// Each step here can be repeated without harm, whatever became of the one before.
const reason = (e) => (noAnswer(e) ? unreachable : e.message);

// Brings receipts and their notes to the server, one after the other, so a
// phone neither draws nor sends several at a time.
// list: those of the sheet. paint: shows how each stands. over: ends it.
function outbox(list, { api, paint, over }) {
  let working = false, after = null;
  const open = () => unsettled(list).filter((x) => !x.removing);
  // As far as either is still to go. A photo sent again after a lost answer is
  // the same receipt, and a note typed over one on its way follows it.
  const bring = async (x) => {
    if (x.kept) {
      const { Note } = x;
      await api("waiting-receipts/change", { ID: x.ID, Note });
      Object.assign(x, { noted: Note, notedAt: performance.now() });
      return;
    }
    x.body ??= await prepared(x.file);
    // Left meanwhile, or signed out: another account may be here by now.
    if (over.aborted) return;
    x.Preview = x.body.Preview;
    paint();
    await api("waiting-receipts", { ID: x.ID, ...x.body });
    x.kept = true;
    x.file = x.body = null;
  };
  const settle = async (x) => {
    x.busy = true;
    paint();
    try {
      while (!settled(x) && !over.aborted) await bring(x);
    } catch (e) {
      if (e.status === 401) throw e;
      // The server says what is wrong with the file, or that the receipt is gone, which needs no note:
      // one sent again after a lost answer may be booked by now.
      x.gone = e.status === 410;
      if (x.gone) Object.assign(x, { kept: true, Note: x.noted });
      Object.assign(x, { why: reason(e), final: x.gone || !!e.final || e.status === 422 });
      // One refused for what it is never got there.
      if (x.final) x.file = x.body = null;
    } finally {
      x.busy = false;
      paint();
    }
  };
  const work = async () => {
    if (working) return;
    working = true;
    try {
      for (let x; !over.aborted && (x = open().find((one) => !one.why)); ) await settle(x);
    } catch {
      // The sign-in has ended: what is unsent waits for the next one.
    }
    working = false;
    const next = after;
    after = null;
    if (!next || over.aborted) return;
    if (open().length) paint();
    else next();
  };
  return {
    work,
    open,
    awaited: () => !!after,
    // What is on its way is waited for once: next follows when all is saved.
    // False with something that failed, or for who does not wait.
    wait(next) {
      const waits = !after && !open().some((x) => x.why);
      after = waits ? next : null;
      paint();
      if (waits) void work();
      return waits;
    },
  };
}

// Takes over what the server had of a receipt of the sheet when it was asked. A
// note typed here goes there still, and one that got there since is the newer
// one; where neither was, the one there may be another account's.
function takeOver(x, r, asked) {
  const typed = x.Note !== x.noted, noted = x.notedAt > asked ? x.noted : r.Note, Note = typed ? x.Note : noted, input = x.row?.querySelector("input");
  if (!typed && input?.value.trim() === x.Note) input.value = Note;
  Object.assign(x, { ...r, Note, noted, kept: true, why: "", file: null, body: null });
}
function newRow(x) {
  const row = document.createElement("li");
  row.dataset.collected = x.ID;
  row.innerHTML = '<span class="collected-picture">' + icon("FileText") + '</span><div class="collected-text"><p><strong></strong> <small></small></p>' +
    '<input class="collected-note" maxlength="200" autocomplete="off" placeholder="Add a note"><p class="collected-why" role="alert"></p></div>' +
    '<details class="menu row-menu"><summary class="secondary">' + icon("Ellipsis") + '</summary><div class="menu-items">' +
    '<button type="button" class="secondary" data-collect="one">Book now</button><button type="button" class="secondary" data-collect="remove">Remove</button></div></details>';
  row.querySelector("input").value = x.Note;
  return row;
}
// Its place in the list may change; what is typed into the row stays.
function paintRow(x, i) {
  const row = (x.row ??= newRow(x)), part = (name) => row.querySelector(name), name = "Receipt " + (i + 1);
  if (part("strong").textContent !== name) {
    part("strong").textContent = name;
    part("input").setAttribute("aria-label", "Note on receipt " + (i + 1));
    part("summary").setAttribute("aria-label", "More for receipt " + (i + 1));
  }
  if (x.Preview && !part("img")) part(".collected-picture").innerHTML = '<img alt="" src="data:image/jpeg;base64,' + esc(x.Preview) + '">';
  part("small").innerHTML = x.kept ? esc(takenAt(x.At)) + (x.Own ? "" : " · " + own(x.By)) : x.busy ? "is being saved…" : "not saved yet";
  part('[data-collect="one"]').hidden = !x.kept || !!x.gone;
  part(".collected-why").innerHTML = x.why ? "<span>" + esc(x.why) + "</span>" + (x.final ? "" : ' <button type="button" class="text-button" data-collect="again">Try again</button>') : "";
}
// What the sheet says about all of them.
function summary({ loading, failed, kept }) {
  if (loading) return "<strong>Loading…</strong>";
  const [title, more] = failed ? ["The receipts saved so far cannot be shown.", failed]
    : kept ? [waitingText(kept), "Already saved. Text and amount follow later, on the computer too."]
    : ["No receipt is waiting", "Each photo is saved at once. Text and amount follow later, on the computer too."];
  return "<strong>" + esc(title) + "</strong><br><span>" + esc(more) + "</span>";
}

/**
 * Collects receipts in an open dialog that holds the frame, until it is closed.
 * @param {HTMLDialogElement} dialog
 * @param {{ user: string, api: (path: string, body?: object) => Promise<any>, ask: (title: string, body: string, act: string) => Promise<boolean>,
 *   counted: (n: number) => void, book: (id?: string) => void, leave: () => void }} page
 *   counted: is told how many wait. book: books them, from the one given. leave: closes the dialog
 */
export function collectReceipts(dialog, { user, api, ask, counted, book, leave }) {
  const list = receiptsUnsent(user) ? unsettled(collected.list) : [], removed = new Set(), over = new AbortController(), part = (name) => dialog.querySelector(name);
  collected = { user, list };
  let loading = true, failed = "";
  const paint = () => {
    if (over.signal.aborted) return;
    list.forEach(paintRow);
    const rows = part(".collected-list"), says = part(".collected p"), kept = list.filter((x) => x.kept && !x.gone).length, said = summary({ loading, failed, kept });
    if (rows.children.length !== list.length || list.some((x, i) => rows.children[i] !== x.row)) rows.replaceChildren(...list.map((x) => x.row));
    // Read out only when it says something else.
    if (says.dataset.said !== said) says.innerHTML = says.dataset.said = said;
    part('[data-collect="reload"]').hidden = !failed;
    part(".take-photo span").textContent = list.length ? "Photograph the next receipt" : "Photograph a receipt";
    part(".book-collected").hidden = !kept;
    part(".collect-ways [data-act]").textContent = box.awaited() ? "Saving…" : "Done";
    if (!loading && !failed) counted(kept);
  };
  const box = outbox(list, { api, paint, over: over.signal });
  const add = (files) => {
    for (const file of files) list.push({ ID: crypto.randomUUID(), Note: "", noted: "", kept: false, By: user, Own: true, At: new Date().toISOString(), file });
    paint();
    // The new line, and below it the button for the next one.
    part(".collect-ways").scrollIntoView({ block: "nearest" });
    void box.work();
  };
  const load = async () => {
    [loading, failed] = [true, ""];
    paint();
    try {
      const asked = performance.now(), stored = await api("waiting-receipts"), here = new Map(list.map((x) => [x.ID, x]));
      // One whose answer was lost turns out to be there.
      for (const r of stored) if (here.has(r.ID)) takeOver(here.get(r.ID), r, asked);
      list.unshift(...stored.filter(({ ID }) => !here.has(ID) && !removed.has(ID)).map((r) => ({ ...r, noted: r.Note, kept: true })));
    } catch (e) {
      if (e.status === 401) return;
      failed = e.message;
    }
    loading = false;
    paint();
    void box.work();
  };
  // Leaves the sheet once all is saved, or without the rest where that is meant.
  const go = async (next) => {
    const end = () => {
      over.abort();
      next();
    };
    const n = box.open().length;
    if (!n) return end();
    if (box.wait(end)) return;
    // Who would rather not lose them leaves once they are saved.
    if (!(await ask(n === 1 ? "Leave without saving 1 receipt?" : "Leave without saving " + n + " receipts?",
      "<p>What the server has not confirmed yet is only on this page and is lost then.</p>", "Leave without saving"))) return void box.wait(end);
    dropUnsentReceipts();
    end();
  };
  const doing = {
    reload: load,
    book: () => go(() => book()),
    one: (x) => go(() => book(x.ID)),
    again(x) {
      x.why = "";
      // Its turn may come only after the ones before it.
      paint();
      void box.work();
    },
    async remove(x) {
      if (!(await ask("Remove this receipt?", "<p>The photo or file is deleted and cannot be brought back.</p>", "Remove receipt"))) return;
      // One under way is removed once it has arrived, and one that may have arrived is removed there too.
      x.removing = true;
      while (x.busy) await new Promise((done) => setTimeout(done, 100));
      try {
        if (x.kept || x.body) await api("waiting-receipts/change", { ID: x.ID, Remove: true });
        // A list asked for before may still name it.
        removed.add(x.ID);
      } catch (e) {
        x.removing = false;
        // Its menu removes it again; "Try again" would save it.
        if (e.status !== 401) Object.assign(x, { why: reason(e), final: true });
        return paint();
      }
      const at = list.indexOf(x);
      // Asked for twice while the server was slow, it is gone by now.
      if (at < 0) return;
      list.splice(at, 1);
      // Left meanwhile, the dialog may show something else.
      if (over.signal.aborted) return;
      paint();
      (list[Math.min(at, list.length - 1)]?.row.querySelector("summary") || part('[data-act="cancel"]')).focus();
    },
  };
  bindSheet(dialog, over, { add, doing, leave: () => go(leave), open: () => box.open().length > 0, noted: () => void box.work(), find: (id) => list.find((x) => x.ID === id) });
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
      const x = of(e.target);
      Object.assign(x, { Note: e.target.value.trim(), why: x.kept ? "" : x.why });
      noted();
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
