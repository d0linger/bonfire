// What the page says when no answer of BONFIRE came: its own words instead of
// the browser's or a proxy's page, and for a save that it may have arrived.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { answerOf, asking, listening, mayChange, noAnswer, patience, reach, refusal, severally, silence } from "../web/reach.js";

const url = "https://bonfire.example/api/years";
const reading = "The server cannot be reached. Check the connection and try again.";
const saving = "The server could not be reached, or its answer was lost. Before you repeat this, check whether it has already been done.";

// Runs with a fetch of its own in place of the browser's.
async function answering(fetching, run) {
  const real = globalThis.fetch;
  globalThis.fetch = fetching;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}
const lost = new TypeError("Failed to fetch");
const failing = (error) => async () => { throw error; };

test("a request without an answer fails in the page's words and keeps its cause", async () => {
  await answering(failing(lost), async () => {
    await assert.rejects(reach(url), (e) => e instanceof TypeError && e.message === reading && e.cause === lost);
    await assert.rejects(reach(url, { method: "POST", body: "{}" }, true), (e) => e instanceof TypeError && e.message === saving && e.cause === lost);
  });
});

test("a request stopped on purpose, or one the browser cannot send, keeps its own reason", async () => {
  const stopped = new DOMException("Stopped.", "AbortError"), late = new DOMException("Timed out.", "TimeoutError");
  for (const reason of [stopped, late]) await answering(failing(reason), () => assert.rejects(reach(url), (e) => e === reason));
  // One of the kind a lost connection has is told apart by its signal.
  const given = new TypeError("Another request took its place");
  await answering(failing(given), () => assert.rejects(reach(url, { signal: AbortSignal.abort(given) }), (e) => e === given));
  // A character no header takes: the connection is not at fault.
  const refused = new TypeError("Cannot convert argument to a ByteString");
  await answering(failing(refused), () => assert.rejects(reach(url, { headers: { Authorization: "Basic \u20ac" } }), (e) => e === refused));
});

test("a question is told apart from a save, and anything unknown counts as a save", () => {
  for (const body of [undefined, {}, { Ops: [], Prints: [] }, { Query: "tent" }, { ClosingPreview: true }, { CheckOperation: "id" }, { Event: "id", Check: true }, { Action: "year-carry", Target: "id" }])
    assert.equal(mayChange(body), false, JSON.stringify(body));
  for (const body of [{ Ops: [{}] }, { Action: "close" }, { Event: "id" }, { Name: "2030" }, { Action: "year-carry", Target: "id", Stamp: "shown" }])
    assert.equal(mayChange(body), true, JSON.stringify(body));
});

test("the server opens a read-only transaction for what the page takes for a question", async () => {
  const source = await readFile(new URL("../server/security.go", import.meta.url), "utf8");
  const [, names] = /case ([^:]+):\s+options = pgx\.TxOptions\{[^}]*pgx\.ReadOnly\}/.exec(source);
  // The last three are questions to the donation reports, which only log them.
  assert.deepEqual([...asking].sort(), [...[...names.matchAll(/"([^"]+)"/g)].map((m) => m[1]), "Vorschau", "Verlauf", "Dateien"].sort());
});

test("an answer may take its time while it keeps arriving, and silence ends it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const passing = async (time) => { t.mock.timers.tick(time); await new Promise(setImmediate); };
  // An answer whose parts are handed over one by one, as a line delivers them.
  const begun = async (status = 200) => {
    let body;
    const stop = new AbortController(), headers = { "X-Bonfire-Release": "test" };
    const response = new Response(new ReadableStream({ start: (c) => void (body = c) }), { status, headers });
    stop.signal.addEventListener("abort", () => body.error(stop.signal.reason));
    const answer = await listening(Promise.resolve(response), stop, 1000);
    return { stop, answer, read: answerOf(answer), end: () => body.close(), part: (text) => body.enqueue(new TextEncoder().encode(text)) };
  };
  const slow = await begun(201);
  assert.deepEqual([slow.answer.status, slow.answer.headers.get("X-Bonfire-Release")], [201, "test"]);
  for (const text of ["[1", ",2", ",3]"]) {
    await passing(900);
    slow.part(text);
    await passing(0);
  }
  slow.end();
  assert.deepEqual(await slow.read, [1, 2, 3]);
  const halted = await begun();
  halted.part("[");
  await passing(0);
  await passing(999);
  assert.ok(!halted.stop.signal.aborted, "given up too early");
  const unread = assert.rejects(halted.read, noAnswer);
  await passing(1);
  assert.ok(halted.stop.signal.aborted, "waited for without end");
  await unread;

  // Before the answer it is the same, and one refused or without content waits for nothing.
  const none = new AbortController();
  const silent = listening(new Promise((_, refuse) => none.signal.addEventListener("abort", () => refuse(none.signal.reason))), none, 1000);
  const unheard = assert.rejects(silent, (e) => e === none.signal.reason);
  await passing(1000);
  assert.ok(none.signal.aborted, "waited for without end");
  await unheard;
  const over = new AbortController(), empty = new Response(null, { status: 204 });
  await assert.rejects(listening(Promise.reject(lost), over, 1000), (e) => e === lost);
  assert.equal(await listening(Promise.resolve(empty), over, 1000), empty);
  await passing(5000);
  assert.deepEqual([slow, { stop: over }].map((x) => x.stop.signal.aborted), [false, false]);
});

test("a request given up after a silence counts as one without an answer, in the page's words", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // As the browser does it: a request stopped fails with the reason given.
  const silent = (url, { signal }) => new Promise((_, refuse) => signal.addEventListener("abort", () => refuse(signal.reason)));
  await answering(silent, async () => {
    for (const [save, words] of [[true, saving], [false, reading]]) {
      const own = new AbortController();
      const given = assert.rejects(listening(reach(url, { signal: own.signal }, save), own, 1000, () => silence(save)),
        (e) => e instanceof TypeError && e.message === words && noAnswer(e) && !e.status);
      t.mock.timers.tick(1000);
      await given;
    }
  });
});

test("a large file has the time a poor connection takes to send it", () => {
  assert.equal(patience(65000), 65000);
  assert.ok(patience(20000, 2000) < 20500, "an entry alone is not waited for longer");
  // The largest receipt, as base64, at 80 kbit a second.
  assert.ok(patience(65000, 5600000) >= 560000);
});

test("an answer comes through as it is", async () => {
  const answer = new Response("[]");
  assert.equal(await answering(async () => answer, () => reach(url)), answer);
});

test("a web page is no refusal of BONFIRE, any other text is", async () => {
  const page = (type = "text/html; charset=utf-8") => new Response("<html><h1>502 Bad Gateway</h1></html>", { status: 502, headers: { "Content-Type": type } });
  assert.equal(await refusal(page()), reading);
  assert.equal(await refusal(page("Text/HTML")), reading);
  assert.equal(await refusal(page(), true), saving);
  assert.equal(await refusal(new Response("Closed.", { status: 409, headers: { "Content-Type": "text/plain" } }), true), "Closed.");
  // One without words, or cut off on its way, still tells something.
  assert.equal(await refusal(new Response("", { status: 502 }), true), saving);
  assert.equal(await refusal({ headers: new Headers(), text: () => Promise.reject(new TypeError("network error")) }), reading);
});

test("an answer that breaks off is marked as one that arrived", async () => {
  assert.deepEqual(await answerOf(new Response('{"a":1}')), { a: 1 });
  await assert.rejects(answerOf(new Response("{"), true), (e) => e.answered === true && e.message === saving);
  await assert.rejects(answerOf(new Response("{")), (e) => e.answered === true && e.message === reading);
});

test("no answer of BONFIRE is told apart from a refusal and from an area that is gone", async () => {
  const caught = (promise) => promise.then(() => assert.fail("It went through."), (error) => error);
  assert.ok(noAnswer(await answering(failing(lost), () => caught(reach(url)))));
  assert.ok(noAnswer(await caught(answerOf(new Response("[{")))));
  const status = (code) => Object.assign(new Error("Refused."), { status: code });
  for (const code of [502, 503, 504]) assert.ok(noAnswer(status(code)), String(code));
  for (const error of [status(403), status(404), status(500), new Error("This workspace is unavailable in the selected fiscal year.")]) assert.ok(!noAnswer(error), error.message + (error.status || ""));
});

test("many are done a few at a time, each once, and the first failure begins nothing further", async () => {
  const pause = () => new Promise((done) => setTimeout(done, 2)), done = [];
  let now = 0, most = 0;
  await severally([1, 2, 3, 4, 5, 6, 7], async (n) => {
    most = Math.max(most, ++now);
    await pause();
    now--;
    done.push(n);
  }, 3);
  assert.deepEqual([most, done.sort()], [3, [1, 2, 3, 4, 5, 6, 7]]);
  const begun = [], failing = Error("The third fails");
  await assert.rejects(severally([1, 2, 3, 4, 5, 6, 7, 8, 9], async (n) => {
    begun.push(n);
    await pause();
    if (n === 3) throw failing;
  }, 3), failing);
  await pause();
  await pause();
  assert.ok(begun.length <= 6, begun.join());
  await severally([], () => assert.fail("nothing to do"));
});
