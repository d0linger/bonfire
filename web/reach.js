// What the page says when BONFIRE itself did not answer. The browser's words
// for it ("Failed to fetch") and the error page of a proxy are for developers,
// and neither says whether something sent for saving arrived.
export const unreachable = "The server cannot be reached. Check the connection and try again.";
const unanswered = (saving) =>
  saving
    ? "The server could not be reached, or its answer was lost. Before you repeat this, check whether it has already been done."
    : unreachable;

// Whether what a request sends may change something. A body without content
// reads a workspace, and these only ask; one not listed here counts as a save.
export const asking = new Set([
  "audit", "journal", "period", "journal-period", "numbers", "prior", "conflict-originals",
  "Vorschau", "Verlauf", "Dateien",
]);
const asks = (body) =>
  asking.has(body.Action) || !!(body.Query || body.Check || body.CheckOperation || body.ClosingPreview) ||
  // Without the stamp of the figures shown, a carry only lists them.
  (body.Action === "year-carry" && !body.Stamp);
export const mayChange = (body) =>
  !!body && !asks(body) && Object.values(body).some((value) => (Array.isArray(value) ? value.length : value));

// A request the browser cannot send at all, as with a character no header
// takes, keeps the browser's words.
function sendable(url, options) {
  try {
    return !!new Request(url, options);
  } catch {
    return false;
  }
}

// Sends a request. One that gets no answer fails with a TypeError, as the
// browser's own does, but with words the page can show; one stopped on purpose
// keeps the reason it was stopped for.
export async function reach(url, options = {}, saving = false) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (options.signal?.aborted || !(error instanceof TypeError) || !sendable(url, options)) throw error;
    throw new TypeError(unanswered(saving), { cause: error });
  }
}

// Gives a request up through its controller once the server has said nothing for
// so long, before its answer or in the middle of it: a connection can stay open
// although nobody is there. An answer whose parts keep arriving takes the time
// it needs. reason() makes the error such a request fails with.
export async function listening(sending, stop, wait, reason = undefined) {
  const heard = (awaited) => {
    const silent = setTimeout(() => stop.abort(reason?.()), wait);
    return awaited.finally(() => clearTimeout(silent));
  };
  const response = await heard(sending);
  if (!response.body) return response;
  const parts = response.body.getReader();
  return new Response(new ReadableStream({
    async pull(answer) {
      const { done, value } = await heard(parts.read());
      if (done) answer.close();
      else answer.enqueue(value);
    },
  }), response);
}

// How long a silence may last while so many characters go out: nothing is heard
// until the last has arrived, over a poor connection at ten a millisecond.
export const patience = (wait, sent = 0) => wait + sent / 10;

// What a request fails with that was given up on after a long silence: to the
// page it is one that got no answer.
export const silence = (saving) => new TypeError(unanswered(saving), { cause: new DOMException("No answer in time.", "TimeoutError") });

// Whether an error says that BONFIRE itself did not answer, or not to the
// end: the errors made here keep what caused them, and a proxy has its own.
export const noAnswer = (error) => !!error.cause || [502, 503, 504].includes(error.status);

// A web page is not an answer of BONFIRE: a proxy shows one while the server
// restarts.
export const isPage = (response) => (response.headers.get("Content-Type") || "").toLowerCase().startsWith("text/html");

// The words of a refusal. A web page has none, nor has one cut off.
export async function refusal(response, saving = false) {
  if (isPage(response)) return unanswered(saving);
  return (await response.text().catch(() => "")) || unanswered(saving);
}

// Does the same for each of many, a few at a time. The first error ends it: what runs by then goes on, nothing new begins.
export async function severally(list, each, atOnce = 4) {
  const left = list.values();
  let failed = false;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (const one of left) {
      if (failed) return;
      try {
        await each(one);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }));
}

// The content of an answer. One that arrived but cannot be read is marked.
export function answerOf(response, saving = false) {
  return response.json().catch((error) => {
    throw Object.assign(new Error(unanswered(saving), { cause: error }), { answered: true });
  });
}
