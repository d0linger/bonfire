// What the page says when no answer of BONFIRE came: its own words instead of
// the browser's or a proxy's page, and for a save that it may have arrived.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { answerOf, asking, mayChange, noAnswer, reach, refusal } from "../web/reach.js";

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

test("an answer comes through as it is", async () => {
  const answer = new Response("[]");
  assert.equal(await answering(async () => answer, () => reach(url)), answer);
});

test("a web page is no refusal of BONFIRE, any other text is", async () => {
  const page = () => new Response("<html><h1>502 Bad Gateway</h1></html>", { status: 502, headers: { "Content-Type": "text/html; charset=utf-8" } });
  assert.equal(await refusal(page()), reading);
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
