// @ts-check
// A receipt that someone else has is asked for with a link (server/receipt_requests.go). Here is what the details of its
// booking say of it: that it is missing, the message that goes out with the link, until when the link works, and at last
// the photo that came, until it is accepted or refused.
import { interfaceLanguage, spokenDay, translatedIn } from "./document-text.js";
import { verbatim } from "./i18n.js";
import { receiptPlace } from "./receipt-view.js";
import { dat, esc, own } from "./workplace.js";

/** @typedef {{ ID: string, Event: string, Booking: string, By: string, At: string, Until: string, Over: boolean, Came: string | null, Name: string, Note: string }} Asked */
/** @typedef {{ Secret: string, Address: string, From: string, Title: string, Partner: string, Day: string, Until: string }} Made */

// What the overview says of those that came, a title and a note.
export const cameTask = (/** @type {number} */ n) =>
  !n ? null : n === 1 ? ["1 requested receipt has arrived", "Look at it and accept it"] : [n + " requested receipts have arrived", "Look at them and accept them"];

/** How far an address leads: to this computer alone, within the own network, or from anywhere, as of those in brackets only a global one does. @param {string} address */
function reaches(address) {
  const { hostname } = new URL(address);
  if (/^(?:localhost|127\..*|\[::1\])$/.test(hostname)) return 0;
  return /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254)\.|^\[(?![23][\da-f]{3}:)|^[^.:]+$|\.(?:local|lan|home|internal|box|arpa)$/.test(hostname) ? 1 : 2;
}
/**
 * The address for others: the one this page has, or the one BONFIRE was set up for where that reaches further.
 * @param {string} here @param {string} set may be empty @returns {{ address: string, outside: boolean }} outside: whether it may open from anywhere
 */
export function linkAddress(here, set) {
  const address = set && reaches(set) > reaches(here) ? set : here;
  return { address, outside: reaches(address) === 2 };
}

/** What goes out with the link; it can be changed before. @param {Made} made @param {string} address @param {string} [language] */
export function requestMessage({ Secret, From, Title, Partner, Day, Until }, address, language = interfaceLanguage()) {
  const which = [Partner, Day.split("-").reverse().join(language === "de" ? "." : "/")].filter(Boolean).join(", ");
  return [
    translatedIn(language, "We still need the receipt for “" + verbatim(Title) + "” (" + verbatim(which) + ").") + " " +
      translatedIn(language, "Please open this link, take a photo of it and send it: no account is needed. The link works until " + verbatim(spokenDay(Until, language, true)) + "."),
    address + "/beleg#" + Secret,
    From,
  ].filter(Boolean).join("\n\n");
}

const key = (/** @type {string} */ name, /** @type {string} */ text, main = false) => '<button type="button"' + (main ? "" : ' class="secondary"') + ' data-request="' + name + '">' + text + "</button>";
const says = (/** @type {string} */ title, /** @type {string} */ text, /** @type {string} */ keys) =>
  '<h4 tabindex="-1">' + title + "</h4><p>" + text + '</p><div class="actions">' + keys + "</div>";

/** @param {Asked | undefined} asked @param {string} attach the button that attaches a receipt by hand */
function requestState(asked, attach) {
  if (!asked)
    return says("The receipt is missing here", "If you do not have it yourself, ask whoever did the shopping. Nobody needs an account for that.", key("ask", "Ask for the receipt", true) + attach);
  if (asked.Came)
    return '<h4 tabindex="-1">The receipt has arrived</h4><div class="receipt-pages"></div>' + (asked.Note && "<p><span>Note</span>: " + own(asked.Note) + "</p>") +
      '<div class="actions">' + key("accept", "Accept receipt", true) + key("refuse", "Not this receipt") + "</div>";
  if (asked.Over) return says("The receipt did not come", "The link for it worked until " + dat(asked.Until) + ".", key("ask", "Ask again", true) + attach);
  return says("The receipt is asked for", esc(verbatim(asked.By) + " made a link that works until " + dat(asked.Until) + ", or until you make a new one."),
    key("ask", "New link") + key("withdraw", "Withdraw request") + attach);
}
/** @param {string} message @param {boolean} outside */
function requestReady(message, outside) {
  const shares = !!navigator.share;
  return '<h4 tabindex="-1">The link is ready</h4><label>Message with the link<textarea rows="9">' + esc(message) + "</textarea></label>" +
    (outside ? "" : '<p class="request-inside">This link opens only in your own network: BONFIRE has no address here that others can reach.</p>') +
    '<div class="actions">' + (shares ? key("share", "Send message", true) : "") + key("copy", "Copy message", !shares) + key("mail", "Prepare email") + key("done", "Done") + '</div><p class="hint" role="status"></p>' +
    '<p class="hint">Whoever opens the link sees which receipt is missing, but no amount and nothing else of the books. BONFIRE shows the link only now; you can make a new one at any time.</p>';
}

/**
 * Shows in a booking's details how it stands with its receipt.
 * @param {HTMLElement} host
 * @param {{ booking: { Event: string, Booking: string }, asked: Asked | undefined, attach: string, api: (path: string, body: object) => Promise<any>,
 *   action: (work: () => Promise<unknown>) => Promise<void>, confirm: (title: string, body: string, act: string) => Promise<boolean>,
 *   load: (receipt: Asked) => Promise<{ file: Blob, name: string }>, accept: (id: string) => Promise<void>, refresh: () => Promise<void>,
 *   again: (said?: string, read?: boolean) => Promise<void> }} page accept: runs by itself, not within an action. refresh: reads the records anew, and never fails.
 *   again: shows the details as they are now; read: after such a reading
 * @returns {{ clear: () => void } | null} the place where the receipt that came is shown; cleared once the details are gone, it lets go of the file
 */
export function showRequest(host, { booking, asked, attach, api, action, confirm, load, accept, refresh, again }) {
  host.innerHTML = requestState(asked, attach);
  const place = asked?.Came ? receiptPlace(host.querySelector(".receipt-pages")) : null;
  void place?.show(load(asked));
  let title = "";
  const message = () => host.querySelector("textarea"), says = (/** @type {string} */ text) => (host.querySelector("[role=status]").textContent = text);
  // Where it stands otherwise by now, as when the receipt has just come or someone else has dealt with it, that is shown.
  const settle = (/** @type {() => Promise<unknown>} */ work) => action(() => work().catch((error) => {
    if (![404, 409].includes(error.status)) throw error;
    return again(error.message);
  }));
  /** @type {Record<string, () => unknown>} */
  const acts = {
    ask: () => settle(async () => {
      /** @type {Made} */
      const made = await api("receipt-requests", booking), { address, outside } = linkAddress(location.origin, made.Address);
      // The booking knows of its link before the message stands there, however that is left.
      await refresh();
      if (!host.isConnected) return;
      title = made.Title;
      host.innerHTML = requestReady(requestMessage(made, address), outside);
      host.querySelector("h4").focus();
    }),
    withdraw: () => settle(async () => {
      if (!(await confirm("Withdraw the request?", "<p>The link stops working at once. The booking stays as it is.</p>", "Withdraw request"))) return;
      await api("receipt-requests", { ...booking, Withdraw: true });
      await again("The link no longer works.");
    }),
    // One text with the link in it: some apps drop an address given beside a text.
    share: () => navigator.share({ text: message().value }).then(() => action(() => again()), (/** @type {Error} */ error) => error.name === "AbortError" || says("Sending does not work here. Copy the message instead.")),
    async copy() {
      const text = message();
      text.select();
      // Without https a page has no clipboard, but what is marked can be copied.
      const copied = (await navigator.clipboard?.writeText(text.value).then(() => true, () => false)) || document.execCommand("copy");
      says(copied ? "Copied. Paste the message where you want to send it." : "Copying does not work here. Mark the message and copy it yourself.");
    },
    mail() {
      const language = interfaceLanguage(), link = document.createElement("a");
      link.href = "mailto:?subject=" + encodeURIComponent(translatedIn(language, "Receipt for “" + verbatim(title) + "”")) + "&body=" + encodeURIComponent(message().value);
      link.click();
    },
    done: () => action(() => again()),
    accept: () => accept(asked.ID).then(() => again("The receipt is attached.", false)).catch((error) => settle(() => Promise.reject(error))),
    refuse: () => settle(async () => {
      if (!(await confirm("Delete this receipt?", "<p>It is not kept, and its link no longer works. You can ask for the right one again.</p>", "Delete receipt"))) return;
      await api("waiting-receipts/change", { ID: asked.ID, Remove: true });
      await again("The receipt is deleted.");
    }),
  };
  host.addEventListener("click", ({ target }) => {
    const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest("[data-request]"));
    if (button) void acts[button.dataset.request]();
  });
  return place;
}
