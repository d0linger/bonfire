// @ts-check
// What opens behind a link that asks for a receipt (server/receipt_requests.go): it says which one is wanted, takes a photo
// or a file of it, shows that once more and sends it. Whoever has the link needs no account, and learns no more of the books.
// The secret stands behind the "#", which no browser sends along with an address: it is in no log on the way.
import { spokenDay } from "./document-text.js";
import { startLanguage, verbatim } from "./i18n.js";
import { answerOf, listening, patience, reach, silence, unreachable } from "./reach.js";
import { prepared } from "./receipt-file.js";

/** @typedef {{ From: string, Title: string, Partner: string, Day: string, Until: string, Received: boolean }} Wanted */

const language = startLanguage(), secret = location.hash.slice(1);
const part = (/** @type {string} */ id) => document.getElementById(id);
const note = /** @type {HTMLInputElement} */ (part("note")), why = part("why"), form = /** @type {HTMLFormElement} */ (part("wanted"));
/** @type {Awaited<ReturnType<typeof prepared>> | null} */
let chosen = null;

/** @param {"waiting" | "wanted" | "arrived" | "over" | "failed"} state */
function show(state) {
  for (const id of ["waiting", "wanted", "arrived", "over", "failed"]) part(id).hidden = id !== state;
  part("until").hidden = state !== "wanted";
  // What has changed is read out, and stands on top.
  /** @type {HTMLElement | null} */ (part(state).querySelector("h1[tabindex]"))?.focus();
}

/**
 * What is wanted, or null where the link no longer works. A connection that falls silent is given up, and the form can be used again: a receipt
 * that did arrive is not taken twice.
 * @param {object} [receipt] the one to send @returns {Promise<Wanted | null>}
 */
async function ask(receipt) {
  const headers = { "X-Bonfire-Link": secret, "Content-Type": "application/json" }, body = receipt && JSON.stringify(receipt), stop = new AbortController();
  const sending = reach("/api/receipt-link", { headers, signal: stop.signal, ...(body && { method: "POST", body }) });
  const response = await listening(sending, stop, patience(20000, body?.length), () => silence(false));
  if (response.ok) return answerOf(response);
  if (response.status === 410) return null;
  throw Error(response.status === 423 ? "No receipt can be taken at the moment. Try again tomorrow."
    // Somebody changed the books at the same moment.
    : response.status === 409 ? "This did not work just now. Try again in a moment."
    : response.status >= 500 ? unreachable : "This file cannot be taken. Choose another one.");
}

/** @param {Wanted | null} wanted */
function told(wanted) {
  if (!wanted) return show("over");
  if (wanted.From) part("from").textContent = wanted.From;
  if (wanted.Received) return show("arrived");
  part("title").textContent = wanted.Title;
  part("partner").textContent = wanted.Partner && wanted.Partner + " · ";
  part("day").textContent = wanted.Day.split("-").reverse().join(language === "de" ? "." : "/");
  part("until").firstElementChild.textContent = "This link is for this one receipt only, until " + verbatim(spokenDay(wanted.Until, language, true)) + ".";
  show("wanted");
}
async function open() {
  show("waiting");
  try {
    // A link that was cut on its way opens nothing.
    told(/^[0-9a-f]{32}$/.test(secret) ? await ask() : null);
  } catch (error) {
    part("failed").firstElementChild.textContent = error.message;
    show("failed");
  }
}

// With a photo in hand, its picture takes the place of the two ways to one.
function hold(/** @type {typeof chosen} */ receipt) {
  chosen = receipt;
  const picture = part("chosen").querySelector("img"), drawn = receipt && /^(?:\/9j|iVBOR)/.test(receipt.File);
  picture.hidden = !drawn;
  picture.src = drawn ? "data:image/" + (receipt.File.startsWith("i") ? "png" : "jpeg") + ";base64," + receipt.File : "";
  part("chosen").querySelector("figcaption").textContent = !receipt ? "" : drawn ? "Can you read everything on it? Then send it." : verbatim(receipt.Name);
  part("ways").hidden = !!receipt;
  part("chosen").hidden = part("go").hidden = !receipt;
}
/** Nothing else can be pressed while something is under way. @param {() => Promise<void>} work */
async function busy(work) {
  why.textContent = "";
  form.ariaBusy = "true";
  for (const field of form.elements) field.toggleAttribute("disabled", true);
  try {
    await work();
  } catch (error) {
    why.textContent = error.message;
  } finally {
    form.ariaBusy = "false";
    for (const field of form.elements) field.toggleAttribute("disabled", false);
  }
}

part("ways").addEventListener("change", ({ target }) => {
  const input = /** @type {HTMLInputElement} */ (target), [file] = input.files;
  if (!file) return;
  void busy(async () => {
    try {
      hold(await prepared(file));
    } finally {
      input.value = "";
    }
  }).then(() => chosen && part("chosen").focus());
});
part("other").addEventListener("click", () => {
  hold(null);
  // A computer shows no way to a camera.
  [...part("ways").querySelectorAll("input")].find((input) => input.getClientRects().length).focus();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!chosen) return;
  const button = part("go").querySelector("button"), said = button.textContent;
  button.textContent = "Sending…";
  void busy(async () => told(await ask({ ...chosen, Note: note.value.trim() }))).finally(() => (button.textContent = said));
});
part("failed").querySelector("button").addEventListener("click", open);
// Another link opened in the same window.
window.addEventListener("hashchange", () => location.reload());
void open();
