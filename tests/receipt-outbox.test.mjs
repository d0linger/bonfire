// A receipt on its way from the phone to the server, while this page or another
// tab of the account gives it a note or removes it, while an answer is lost, the
// phone's storage fails or this page is closed: tried at every moment of the way.
// That storage, the browser's locks and the server are stand-ins, with as much of
// each as receipts use.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const web = new URL("../web/", import.meta.url).href, ID = "receipt", names = ["this page", "the other tab"];
// Each tab has modules of its own, whose storage and locks know whose they are: what one imports carries its number along.
const tabOf = (url) => (url?.startsWith(web) ? new URL(url).search.slice(1) : "");
registerHooks({
  resolve(name, context, next) {
    const found = next(name, context), tab = tabOf(context.parentURL);
    return tab && found.url.startsWith(web) ? { ...found, url: found.url + "?" + tab } : found;
  },
  load(url, context, next) {
    const found = next(url, context), tab = tabOf(url);
    return tab ? { ...found, source: "const { indexedDB, navigator } = globalThis.browser[" + tab + "];" + found.source } : found;
  },
});
Object.assign(globalThis, {
  window: { addEventListener() {} }, document: { hidden: false, addEventListener() {} },
  setTimeout: (work) => setImmediate(work), clearTimeout: (one) => clearImmediate(one),
});
const tick = () => new Promise((done) => setImmediate(done));

const phone = { receipts: new Map(), files: new Map() }, server = { waiting: new Map(), came: false, locked: false, faults: [] };
// moment: what comes before each step of this page. first: what the other tab asks for now comes before what this page has asked for.
let tabs = [], line = Promise.resolve(), turn = Promise.resolve(), moment = async () => "", first = false;

function store(name, asked) {
  const ask = (work) => {
    const request = { result: undefined };
    asked.push([request, work]);
    return request;
  };
  return {
    get: (id) => ask(() => structuredClone(phone[name].get(id))),
    put: (value, id = value.ID) => ask(() => void phone[name].set(id, structuredClone(value))),
    delete: (id) => ask(() => void phone[name].delete(id)),
    index: () => ({ getAll: (user) => ask(() => structuredClone([...phone[name].values()].filter((one) => one.User === user))) }),
  };
}
// One transaction after the other, in the order they are asked for; those of a closed tab no longer.
const storage = (whose) => ({
  createObjectStore: () => ({ createIndex() {} }),
  transaction() {
    const asked = [], all = { objectStore: (name) => store(name, asked) }, tab = tabs[whose];
    const run = (says) => {
      if (tab.closed) return;
      const before = Object.entries(phone).map(([name, map]) => [name, new Map(map)]);
      for (let one; (one = asked.shift()); ) {
        one[0].result = one[1]();
        one[0].onsuccess?.();
      }
      if (says !== "fails") return void all.oncomplete();
      // Nothing of it holds.
      Object.assign(phone, Object.fromEntries(before));
      all.onabort();
    };
    if (whose && first) queueMicrotask(run);
    else line = line.then(() => (whose || tab.closed ? "" : moment())).then(run);
    return all;
  },
});
// One tab at a time, and a closed one lets go.
const lock = (whose, work) => {
  const tab = tabs[whose], mine = turn.then(() => (tab.closed ? new Promise(() => {}) : work()));
  turn = turn.then(() => Promise.race([mine.catch(() => {}), tab.end.promise]));
  return mine;
};
globalThis.browser = [0, 1, 2].map((whose) => ({
  indexedDB: {
    open() {
      const asked = { result: storage(whose) };
      queueMicrotask(() => {
        asked.onupgradeneeded();
        asked.onsuccess();
      });
      return asked;
    },
  },
  navigator: { locks: { request: (_, work) => lock(whose, work), query: async () => ({ held: [] }) } },
}));

const refused = (status) => Object.assign(Error("status " + status), { status });
// What the server does with a receipt (server/waiting_receipts.go).
function serve(path, body) {
  const { waiting } = server;
  if (!body) return structuredClone([...waiting.values()]);
  if (server.locked) throw refused(423);
  if (path === "waiting-receipts") {
    if (!body.File) {
      server.faults.push("sent without its photo");
      throw refused(422);
    }
    // One booked or removed does not come back.
    if (!waiting.has(ID) && server.came) throw refused(410);
    if (!waiting.has(ID)) waiting.set(ID, { ID, At: body.At, Note: "" });
    server.came = true;
    return { waiting: waiting.size };
  }
  if (body.Remove) waiting.delete(ID);
  else if (waiting.has(ID)) waiting.get(ID).Note = body.Note;
  else throw refused(410);
  return { saved: true };
}

const outboxes = [];
for (const tab of [0, 1, 2]) outboxes.push((await import(web + "receipt-outbox.js?" + tab)).receiptOutbox);
function open(whose, user) {
  const tab = (tabs[whose] = { idle: false, closed: false, offline: false, end: Promise.withResolvers() });
  const step = async () => {
    if (tab.offline || (!whose && (await moment()) === "lost")) throw Error("no answer");
    // The page of a closed tab goes no further.
    if (tab.closed) await new Promise(() => {});
  };
  tab.box = outboxes[whose](user, {
    account: () => (tab.idle || tab.closed ? undefined : user),
    changed() {},
    async api(path, body) {
      await step();
      const answer = serve(path, body);
      await step();
      return answer;
    },
  });
  tab.close = () => {
    tab.closed = true;
    tab.end.resolve();
  };
  return tab;
}

const starts = { "a new photo": {}, "a photo with a note": { Note: "Valve" }, "a note on one the server has": { kept: true, Note: "Valve" } };
let users = 0;
/**
 * @param {{ start: string, acts: [number, "note" | "remove", number][], second?: boolean, stays?: boolean, slow?: number, lost?: number, dies?: number, fails?: number }} way
 *   acts: in which tab, what, and at which moment. second: the other tab has sent it before this page gets its turn. stays: the
 *   other tab stays open, else it closes with its act. slow: the moment that takes longer than all else. lost: the one with no
 *   answer. dies: the one this page is closed at. fails: the one from which the storage refuses twice, as it is asked once more
 * @returns {Promise<string>} what is wrong in the end
 */
async function run({ start, acts, second = false, stays = false, slow, lost, dies, fails }) {
  const user = "user " + users++, begins = { Note: "", kept: false, ...starts[start] };
  for (const map of [phone.receipts, phone.files, server.waiting]) map.clear();
  Object.assign(server, { came: false, faults: [] });
  line = turn = Promise.resolve();
  moment = async () => "";
  phone.receipts.set(ID, { ID, User: user, At: "2026-03-14T10:00:00.000Z", noted: "", Name: "receipt.pdf", Preview: "", ...begins });
  if (begins.kept) serve("waiting-receipts", { ID, File: "photo" });
  else phone.files.set(ID, "photo");
  const page = open(0, user), other = open(1, user), left = [...acts];
  // Both list it, with the sheet open.
  for (const tab of [page, other]) {
    tab.box.shown = tab.idle = true;
    await tab.box.start();
    tab.idle = false;
  }
  if (second) await other.box.work();
  // wanted: the notes that may stand there in the end. from: the tab the last one was typed in. told: a removal got no answer, and the
  // page has said so. behind: only the next visit can tell.
  let step = 0, wanted = [begins.Note], from = -1, removed = false, told = false, behind = false;
  const act = async () => {
    const [whose, what] = left.shift(), tab = tabs[whose], x = tab.box.list[0], note = left.length ? "Gloss" : "Primer";
    // A page that is done with it no longer shows it, and one that closes tells the server nothing.
    if (!x || x.removed || x.removing || tab.closed || (whose && !stays && what === "remove" && x.kept)) return;
    const lay = phone.receipts.has(ID), known = [phone.receipts, server.waiting].some((all) => all.get(ID)?.Note === wanted[0]);
    const done = tab.box[what](x, note).catch(() => (what === "remove" ? (told = true) : server.faults.push("a note refused")));
    if (whose) {
      tab.offline = !stays;
      first = true;
      await (stays ? tick().then(tick) : done);
      first = false;
      if (!stays) tab.close();
      behind ||= !stays && !lay;
    }
    if (what === "remove") removed = true;
    // Typed in a tab that did not know it was sent, and that closed before it could say so: only then a note is lost.
    else if (!whose || stays || lay || x.kept) {
      // Typed before the one of the other tab was anywhere but there, either may count.
      wanted = from === 1 - whose && !known ? [...wanted, note] : [note];
      from = whose;
    }
  };
  moment = async () => {
    const now = step++;
    while (left[0]?.[2] === now && page.box.list.length) await act();
    for (let i = 0; now === slow && i < 25; i++) await tick();
    if (now === dies) page.close();
    return now === lost ? "lost" : now === fails || now === fails + 1 ? "fails" : "";
  };
  const wrong = () => {
    const there = server.waiting.get(ID);
    if (phone.receipts.size || phone.files.size) return "still on the phone";
    if (told) return "";
    if (removed) return there ? "removed, but at the server" : "";
    return !there ? "lost" : wanted.includes(there.Note) ? "" : "with the note " + JSON.stringify(there.Note) + ", not " + wanted;
  };
  // As it should be, and quiet. An act whose moment never comes is made then, one after the other.
  const ends = async () => {
    for (let i = 0, quiet = 0; i < 300 && quiet < 35; i++) {
      quiet = left.length || wrong() ? 0 : quiet + 1;
      await tick();
      if (left.length && i % 40 === 39) await act();
    }
    return wrong();
  };
  void page.box.work();
  let says = await ends();
  if (says && (behind || fails !== undefined || (dies !== undefined && !stays))) {
    for (const tab of [page, other]) tab.close();
    moment = async () => "";
    void open(2, user).box.start();
    says = await ends();
  }
  for (const tab of tabs) tab.close();
  return [...new Set(server.faults), says].filter(Boolean).join(", ");
}

const moments = [...Array(10).keys()];
async function all(ways) {
  const wrong = [];
  for (const way of ways) {
    const says = await run(way);
    if (says) wrong.push(way.start + ": " + way.acts.map(([whose, what, at]) => names[whose] + ", " + what + " at " + at).join("; ") + " " + JSON.stringify({ ...way, start: undefined, acts: undefined }) + ": " + says);
  }
  assert.deepEqual(wrong.slice(0, 20), [], wrong.length + " of " + ways.length);
}
const acts = [0, 1].flatMap((whose) => ["note", "remove"].flatMap((what) => moments.map((at) => [whose, what, at])));
const each = (make) => Object.keys(starts).flatMap((start) => [false, true].flatMap((second) => [false, true].flatMap((stays) => acts.flatMap((act) => make(act).map((way) => ({ start, second, stays, acts: [act], ...way }))))));

test("while the books can only be read a photo stays on the phone, and goes out by itself afterwards", async () => {
  moment = async () => "";
  Object.assign(server, { came: false, locked: true });
  phone.receipts.set(ID, { ID, User: "locked", At: "2026-03-14T10:00:00.000Z", noted: "", Name: "receipt.pdf", Preview: "", Note: "Valve", kept: false });
  phone.files.set(ID, "photo");
  const { box, close } = open(0, "locked");
  box.shown = true;
  await box.start();
  await box.work();
  const [receipt] = box.list;
  assert.deepEqual([box.locked, receipt.held, receipt.kept, receipt.why || "", receipt.final || false], [true, true, false, "", false]);
  assert.deepEqual([phone.files.size, server.waiting.size], [1, 0]);
  server.locked = false;
  await box.work();
  for (let i = 0; i < 50 && phone.files.size; i++) await tick();
  assert.deepEqual([server.waiting.get(ID).Note, phone.receipts.size, phone.files.size, box.locked], ["Valve", 0, 0, false]);
  close();
});

test("a note or a removal in either tab holds at every moment, whichever answer is lost", () =>
  all(each(() => [undefined, ...moments].map((lost) => ({ lost })))));

test("so it does when this page is closed at any moment after it", () =>
  all(each(([whose, , at]) => (whose ? moments.slice(at).map((dies) => ({ dies })) : []))));

test("or when the phone's storage fails at any moment", () => all(each(() => moments.map((fails) => ({ fails })))));

test("of two, a removal holds, and otherwise the note typed last, also while an answer takes long", () =>
  all(each((act) => acts.filter((next) => next[2] >= act[2]).flatMap((next) => [undefined, next[2]].map((slow) => ({ acts: [act, next], slow }))))));
