// Brings receipts to the server, one after the other, so a phone neither draws
// nor sends several at a time. Each lies on the device first and leaves it once
// the server has it: one photographed without a network outlasts closing
// BONFIRE, and goes out as soon as BONFIRE is open with one again. The sheet
// that collects them (waiting-receipts.js) shows how each stands; without it
// the sending goes on just the same.
import { heldReceipt, heldReceipts, holdReceipt, letAllGo, letReceiptGo } from "./device-receipts.js";
import { attachmentNameFits } from "./evidence.js";
import { b64, from64 } from "./files.js";
import { attachmentLimit, fitPhoto, isReceiptFile } from "./photo.js";
import { noAnswer, unreachable } from "./reach.js";
import { readCode } from "./receipt-photo.js";

/**
 * A receipt in the sheet, or on its way to the server.
 * Note: as typed, noted: as the server has it, notedAt: since when it is known there, stored: what this page knows to lie on the device. kept: the server has the receipt.
 * file: as chosen, until it is prepared. File: prepared, in base64, until the device or the server has it. held: it is on the device.
 * Printed, Amount: day, time and cents from its code (receipt-code.js), looked: whether anybody has looked for one.
 * tried: a try got no answer. late: it could not be sent at first. why: what refused it. final: no further try changes that.
 * asking: whether it is to be cut out of its photo is still open, and it goes nowhere before.
 * gone: booked or removed elsewhere meanwhile. removing: on its way out, and sent no more. removed: gone here, and the server is still to be told.
 * giving: the booking it is on its way to (receipt-match.js). given: that booking, once it has the receipt. missed: why it does not have it.
 * @typedef {{ ID: string, Note: string, noted?: string, notedAt?: number, stored?: { Note?: string }, kept: boolean, By?: string, Own?: boolean, At: string, Name?: string, Preview?: string,
 *   Printed?: string, Amount?: number, looked?: boolean,
 *   file?: File | null, File?: string | null, held?: boolean, making?: Promise<void>, asking?: boolean, busy?: boolean, tried?: boolean, late?: boolean, why?: string, final?: boolean,
 *   gone?: boolean, removing?: boolean, removed?: boolean, giving?: import("./receipt-match.js").Fit | null, given?: import("./receipt-match.js").Fit, missed?: string, row?: HTMLElement }} Collected
 */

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
  if (!(await isReceiptFile(fitted))) throw refusal("Attach a PDF, JPEG or PNG file of up to 4 MiB.");
  if (!attachmentNameFits(fitted.name)) throw refusal("The file name is too long (255 characters at most).");
  return { Name: fitted.name, File: await b64(fitted), Preview: await smallPicture(fitted) };
}

export const settled = (x) => x.kept && x.Note === x.noted && !x.removed;
// A note that comes from elsewhere shows in its row, unless something else is being typed there.
export function giveNote(x, Note) {
  const input = x.row?.querySelector("input");
  if (input?.value.trim() === x.Note) input.value = Note;
  x.Note = Note;
}
// How long until the next try when nobody answered.
const pauses = [5000, 15000, 30000, 60000];
// One tab at a time, where the browser can tell.
const alone = (work) => (navigator.locks ? navigator.locks.request("bonfire-receipts", work) : work());
// While one is still to be cut out of its photo in a tab, that tab holds this for it: the others leave it alone.
const question = (id) => "bonfire-receipt-" + id;
// A browser short of space keeps what is on it from being cleared, once asked.
let safe = false;
function keepSafe() {
  if (!safe) navigator.storage?.persist?.().catch(() => {});
  safe = true;
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const failed = (x) => x.why || x.tried;
// How many receipts wait, and of how many the code gave day and amount.
export const countWaiting = (list) => ({ waiting: list.length, read: list.filter((r) => r.Printed && r.Amount).length });

// Each account that signs in on this page has one of its own.
const boxes = new Map();
/**
 * @param {string} user
 * @param {{ api: (path: string, body?: object) => Promise<any>, account: () => string | undefined, changed: (news: { waiting?: number, sent?: number }) => void }} page
 *   account: whom this page is signed in as now. changed: is told how many wait at the server, how many that lay here were sent, or only that what is still here has changed
 * @returns {Outbox}
 */
export function receiptOutbox(user, page) {
  if (!boxes.has(user)) boxes.set(user, new Outbox(user, page));
  return boxes.get(user);
}

class Outbox {
  /** @type {Collected[]} */
  list = [];
  // The IDs of those sent only after a while: the sheet says so.
  sentLate = new Set();
  // The sheet draws them while it is open, and asks whether a receipt is to be cut out of its photo (receipt-crop.js).
  shown = false;
  paint() {}
  /** @type {((photo: File, wanted: () => boolean) => Promise<File | null>) | null} */
  crop = null;
  // What the page behind says of those only this device has.
  told = "";
  // The books could only be read at the last try (423): what lies on this device goes there once that is settled.
  locked = false;
  // Who waits for what is under way, and whether for all of it.
  #after = null;
  #making = Promise.resolve();
  #giving = Promise.resolve();
  #working = false;
  #tries = 0;
  #timer;

  constructor(user, { api, account, changed }) {
    Object.assign(this, { user, api });
    this.mine = () => account() === user;
    this.tell = (news) => this.mine() && changed(news);
    const wake = () => document.hidden || void this.work();
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
  }
  #open = () => this.list.filter((x) => !settled(x) && !x.removing);
  #drop = (x) => this.list.includes(x) && this.list.splice(this.list.indexOf(x), 1);
  // The next one to send, or to take off the device: the sheet may have found it at the server.
  #next = () => this.list.find((x) => !x.removing && (settled(x) ? x.held : !x.why && !x.asking && (x.kept || x.removed || x.held || x.File)));
  // Without the sheet only what is still to go is kept in mind.
  #tidy = () => this.list.splice(0, this.list.length, ...this.list.filter((x) => x.removing || x.held || !settled(x)));

  // On the device, and off it again. Where it keeps nothing, a receipt stays on this page only.
  async #hold(x) {
    const { ID, At, Note, noted, kept, Name, Preview, Printed, Amount, looked, removed } = x;
    const stored = removed ? { ID, User: this.user, At, removed } : { ID, User: this.user, At, Note, noted, kept, Name, Preview, Printed, Amount, looked };
    const held = await holdReceipt(stored, x.File || undefined).catch(() => false);
    // What lies there then is the photo this one was cut out of, or the one removed: it must not go instead.
    if (!held && (x.File || removed)) await this.#letGo(x);
    x.held ||= held;
    if (held) Object.assign(x, { File: null, stored });
    // Sent, or given up, while it was being written.
    if (settled(x)) await this.#letGo(x, true);
    else if (!this.list.includes(x)) await this.#letGo(x);
  }
  // sent: the server knows all this page knows of it. What another tab has written there since stays then, and is returned.
  async #letGo(x, sent) {
    const stays = x.held && (await letReceiptGo(x.ID, sent && x.stored).catch(() => {}));
    if (!stays) x.held = false;
    return stays;
  }

  /** @param {Iterable<File>} files */
  add(files) {
    // Several at once keep their order, as the lists go by the time.
    let at = Date.now();
    for (const file of files) {
      const x = { ID: crypto.randomUUID(), Note: "", noted: "", kept: false, By: this.user, Own: true, At: new Date(at++).toISOString(), file };
      this.list.push(x);
      this.#make(x);
    }
    this.paint();
  }
  // Every one is safe on the device before the first question comes up.
  #make(x) {
    const { file } = x;
    x.asking = !!this.crop && file.type.startsWith("image/");
    if (x.asking) void navigator.locks?.request(question(x.ID), () => x.making).catch(() => {});
    this.#making = this.#making.then(() => this.#prepare(x, file));
    x.making = this.#making.then(async () => {
      if (x.Preview && this.list.includes(x)) await this.#refine(x, file);
      x.asking = false;
      this.#goOn();
      void this.work();
    });
  }
  async #prepare(x, file) {
    if (x.removing) return;
    try {
      Object.assign(x, await prepared(file), { file: null });
      if (this.list.includes(x)) await this.#hold(x);
    } catch (e) {
      Object.assign(x, { why: e.message, final: !!e.final });
      if (x.final) x.file = null;
    }
    this.#goOn();
  }
  // The receipt cut out of its photo, where the person wants that, and what its code says: the photo as it was taken has every detail of it.
  async #refine(x, photo) {
    const cut = await this.crop?.(photo, () => this.list.includes(x) && !x.removing), made = cut && (await prepared(cut).catch(() => null));
    if (cut && !made) {
      // The whole photo must not go in its place: "Try again" asks once more.
      Object.assign(x, { why: "The receipt could not be cropped. Try again.", file: photo, File: null });
      return void (await this.#letGo(x));
    }
    if (made && this.list.includes(x)) await this.#hold(Object.assign(x, made));
    x.asking = false;
    this.#goOn();
    if ((await this.#look(x, photo)) && this.list.includes(x)) await this.#hold(x);
  }
  // Whether its code says anything. Without a network the first time, it is looked for once more before it is sent.
  async #look(x, photo) {
    const code = await readCode(photo);
    if (code !== undefined) x.looked = true;
    if (code) Object.assign(x, { Printed: code.Printed, Amount: code.Amount });
    return !!code;
  }
  // What an earlier visit has left on the device joins what this page has, and is sent. One another tab is still asking about
  // is that tab's: what it leaves behind is looked for once it is done with it.
  async start() {
    // Asked in this order: a receipt lies there only once its tab holds the lock.
    const left = await heldReceipts(this.user).catch(() => []), { held = [] } = (await navigator.locks?.query().catch(() => null)) || {};
    const known = new Set(this.list.map((x) => x.ID)), asked = new Set(held.map(({ name }) => name));
    for (const { User, ...one } of left) {
      if (known.has(one.ID)) continue;
      if (asked.has(question(one.ID))) void navigator.locks.request(question(one.ID), () => {}).then(() => this.start());
      else this.list.push({ ...one, By: User, Own: true, held: true, stored: one, late: true });
    }
    this.paint();
    await this.work();
  }

  // As far as anything is still to go. A photo sent again after a lost answer is the same receipt, and a note typed over
  // one on its way follows it.
  async #bring(x, File) {
    const { ID, Name, Preview, At, Note } = x;
    if (x.removed) {
      await this.api("waiting-receipts/change", { ID, Remove: true });
      await this.#letGo(x);
      this.#drop(x);
    } else if (x.kept) {
      await this.api("waiting-receipts/change", { ID, Note });
      Object.assign(x, { noted: Note, notedAt: performance.now() });
    } else {
      // What the device does not hand out now it may hand out later.
      if (!File) throw Error("no picture");
      // Its code may still be looked for.
      await x.making;
      if (Preview && !x.looked) await this.#look(x, from64(File, "image/jpeg"));
      // Read from the device meanwhile: another account may be here by now.
      if (!this.mine()) return;
      const { Printed, Amount } = x;
      const { waiting, read } = await this.api("waiting-receipts", { ID, Name, File, Preview, At, ...(Printed && { Printed }), ...(Amount && { Amount }) });
      Object.assign(x, { kept: true, File: null });
      // The sheet counts its own.
      if (!this.shown) this.tell({ waiting, read });
    }
  }
  // What lies on the device has the last word: another tab of this account may have brought it, given it a note or removed it.
  #follow(x, there) {
    if (!there) return false;
    const { noted, Printed, Amount } = there;
    if (there.kept && !x.kept) Object.assign(x, { noted, Printed, Amount, kept: true });
    if (there.removed) x.removed = true;
    else if (there.Note !== x.stored.Note) {
      // One typed here that does not lie there yet is newer.
      if (x.Note === x.stored.Note) giveNote(x, there.Note);
      x.stored = { Note: there.Note };
    }
    return true;
  }
  // It is gone from the device, and the server knows what became of it.
  async #elsewhere(x) {
    const { stored } = x, all = await this.api("waiting-receipts"), there = all.find((r) => r.ID === x.ID), again = x.stored !== stored;
    if (!this.shown) this.tell(countWaiting(all));
    if (!there) throw Object.assign(Error("This receipt is no longer waiting: someone booked or removed it."), { status: 410 });
    const { Note, At, Printed, Amount } = there;
    // One typed here since then goes there still, and may lie on the device again.
    if (!again && x.Note === stored.Note) giveNote(x, Note);
    Object.assign(x, { noted: Note, At, Printed, Amount, kept: true, held: again });
  }
  // Says whether nobody answered: then the others need no try either.
  async #settle(x) {
    if (!this.mine() || x.removing) return false;
    x.busy = true;
    this.paint();
    try {
      const there = x.held && !x.removed ? await heldReceipt(x.ID).catch(() => null) : null;
      if (there === undefined) await this.#elsewhere(x);
      this.#follow(x, there);
      do {
        while (this.list.includes(x) && !settled(x) && !x.removing && this.mine()) await this.#bring(x, x.File || there?.File);
        // It leaves the device only as this page knows it: what another tab has written there meanwhile is sent as well.
      } while (settled(x) && this.#follow(x, await this.#letGo(x, true)));
      if (settled(x)) x.tried = this.locked = false;
    } catch (e) {
      if (e.status === 401) throw e;
      // Gone, it needs no note either: one sent again after a lost answer may be booked by now.
      if (e.status === 410) {
        await this.#letGo(x);
        Object.assign(x, { kept: true, Note: x.noted, gone: true, final: true, why: e.message, File: null });
      } else if (e.status >= 400 && e.status < 500 && e.status !== 429 && !(e.status === 423 && x.held)) Object.assign(x, { why: e.message, final: e.status === 422 });
      else {
        this.locked = e.status === 423;
        return true;
      }
    } finally {
      x.busy = false;
      this.#goOn();
    }
    return false;
  }
  async work() {
    clearTimeout(this.#timer);
    if (this.#working || !this.mine()) return;
    this.#working = true;
    let silent = false, sent = 0;
    try {
      for (let x; !silent && this.mine() && (x = this.#next()); ) {
        const { kept, late } = x;
        silent = await alone(() => this.#settle(x));
        if (kept || !x.kept || !late || x.gone || x.removed) continue;
        sent++;
        this.sentLate.add(x.ID);
      }
    } catch {
      // The sign-in has ended: what is unsent waits for the next one.
    }
    this.#working = false;
    if (silent) this.#later();
    else this.#tries = 0;
    this.#goOn();
    if (!this.shown) this.#tidy();
    this.tell({ sent: this.shown ? 0 : sent });
  }
  #later() {
    for (const x of this.#open()) if (!x.why && !x.file) Object.assign(x, { tried: true, late: true });
    if (this.#open().some((x) => x.held)) keepSafe();
    this.#timer = setTimeout(() => document.hidden || void this.work(), pauses[Math.min(this.#tries++, pauses.length - 1)]);
  }

  // What leaving the sheet would lose, being on this page alone.
  lost = () => this.#open().filter((x) => !x.removed && !x.held);
  // What it waits for: those, the ones that may still be cut out, and with all what is on its way.
  awaited(all = false) {
    return this.list.filter((x) => x.giving || (!settled(x) && !x.removing && !x.removed && (!x.held || x.asking || (all && !failed(x)))));
  }
  waits = () => !!this.#after;
  // Has next follow once nothing of it is left. False with something that failed, or for who does not wait.
  wait(next, all) {
    const waits = !this.#after && !this.awaited(all).some(failed);
    this.#after = waits ? { next, all } : null;
    this.paint();
    if (waits) void this.work();
    return waits;
  }
  #goOn() {
    const { next, all } = this.#after || {}, rest = next ? this.awaited(all) : [];
    if (next && (!rest.length || rest.some(failed))) this.#after = null;
    this.paint();
    if (next && !rest.length) next();
  }
  giveUp() {
    this.lost().forEach(this.#drop);
  }
  // The sheet has closed.
  close() {
    this.#after = null;
    this.tell({});
    Object.assign(this, { shown: false, paint() {}, crop: null });
    this.#tidy();
  }

  // A note typed by hand is on the device as well until the server has it.
  async note(x, text) {
    Object.assign(x, { Note: text, why: x.kept ? "" : x.why });
    if (!settled(x) && !x.file) await this.#hold(x);
    this.paint();
    void this.work();
  }
  again(x) {
    x.why = "";
    // Its turn may come only after the ones before it.
    this.paint();
    if (x.file) this.#make(x);
    else void this.work();
  }
  // One under way is removed once it has arrived. What the server has for sure stays for everybody until it says that it is gone.
  // What may have arrived is gone here at once: that is noted before the server is told, so it holds whatever happens meanwhile.
  async remove(x) {
    x.removing = true;
    await x.making;
    while (x.busy) await pause(100);
    if (!x.kept && (x.held || x.File)) {
      Object.assign(x, { removed: true, removing: false, File: null, why: "" });
      await this.#hold(x);
      return void this.work();
    }
    try {
      if (x.kept) await this.api("waiting-receipts/change", { ID: x.ID, Remove: true });
    } catch (e) {
      x.removing = false;
      // It is still there, and a note of it that is not at the server yet goes on.
      void this.work();
      throw noAnswer(e) ? Error(unreachable) : e;
    }
    await this.#letGo(x);
    this.#drop(x);
  }

  // To the booking it fits, one after the other. Nothing more of it is sent then, not even a note.
  give(x, fit, attach) {
    Object.assign(x, { giving: fit, removing: true, missed: "" });
    this.paint();
    return (this.#giving = this.#giving.then(async () => {
      while (x.busy) await pause(100);
      try {
        await attach(x.ID, fit.row.ID, this.mine);
        Object.assign(x, { given: fit, gone: true, why: "", Note: x.noted });
        await this.#letGo(x);
      } catch (e) {
        // A sign-in that ended has said so itself.
        if (e.status !== 401) x.missed = noAnswer(e) ? unreachable : e.message;
        // Who was about to leave sees that it did not work.
        this.#after = null;
      }
      Object.assign(x, { giving: null, removing: false });
      this.#goOn();
      void this.work();
    }));
  }

  // It is at a booking already, though nobody here gave it there for sure. Why it was refused before is still said.
  found(x, fit) {
    Object.assign(x, { given: fit, gone: true, why: "", missed: x.missed === unreachable ? "" : x.missed, Note: x.noted });
    void this.#letGo(x);
  }

  unsent = () => this.#open().some((x) => !x.removed);
  // Those a try has not brought to the server.
  stuck = () => this.#open().filter((x) => !x.removed && !x.kept && failed(x)).length;
  // Before a sign-out: how many are only here, after one more try that takes a moment at most.
  async left() {
    void this.work();
    for (let i = 0; this.#working && i < 40; i++) await pause(100);
    const known = new Set(this.#open().filter((x) => !x.removed).map((x) => x.ID));
    for (const { ID, removed } of await heldReceipts(this.user).catch(() => [])) if (!removed) known.add(ID);
    return known.size;
  }
  // Signed out: nothing of the account stays on the device. False where it does not let go of them: then they are all here still, for who stays.
  async forget() {
    const all = this.list.splice(0);
    await Promise.all([this.#making, ...all.map((x) => x.making)]);
    const gone = await letAllGo(this.user).then((kept) => kept || !all.some((x) => x.held), () => false);
    if (gone) this.told = "";
    else this.list.push(...all);
    return gone;
  }
}
