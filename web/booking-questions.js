// @ts-check
// What an auditor asks about a booking and what is answered (server/booking_questions.go): the messages one below the
// other and the form for the next one, in the details of the booking and in the receipt check.
import { dayAndTime, esc, own, today } from "./shared.js";

/** @typedef {{ ID: string, Text: string, By: string, Answer: boolean, Mine: boolean, At: string }} Message */

/** "today, 10:02", or the day in words. @param {string} moment */
function when(moment) {
  const [day, time] = dayAndTime(moment);
  return (today(new Date(moment)) === today() ? "today" : day) + ", " + time;
}
/** @param {Message} message */
const said = ({ Answer, Mine, Text, By, At }) =>
  Answer
    ? '<div class="message answer"><p><strong>' + own(By) + "</strong> · " + esc(when(At)) + '</p><p class="message-text" translate="no">' + esc(Text) + "</p></div>"
    : '<div class="message"><p class="message-text" translate="no">' + esc(Text) + '</p><p class="muted">' + (Mine ? "Sent to the cashier" : own(By)) + " · " + esc(when(At)) + "</p></div>";
/** The messages of a booking, the first one first. @param {Message[]} messages */
export const messageList = (messages) => messages.map(said).join("");

const key = (/** @type {string} */ name, /** @type {string} */ text, look = "secondary") => '<button type="button"' + (look && ' class="' + look + '"') + ' data-question="' + name + '">' + text + "</button>";
/** @param {boolean} audits @param {boolean} back whether there is something to go back to */
const form = (audits, back) =>
  "<form><label>" + (audits ? "Your question" : "Your answer") + '<textarea name="Text" rows="3" maxlength="1000" required></textarea></label>' +
  (audits ? '<p class="hint">The cashier finds it under “To do” and answers here.</p>' : "") +
  '<div class="message-keys"><button>' + (audits ? "Send to the cashier" : "Send answer") + "</button>" + (back ? key("back", "Cancel") : "") + "</div></form>";

/**
 * Shows the messages of a booking, and what this account can do next.
 * @param {HTMLElement} host
 * @param {{ booking: { Event: string, Booking: string }, messages: Message[], audits: boolean, more?: number, api: (path: string, body: object) => Promise<any>,
 *   action: (work: () => Promise<unknown>) => Promise<void>, again: (said?: string) => Promise<void> }} page audits: for an auditor, who asks; anybody else here answers.
 *   more: where else a message waits. again: shows the messages as they are now
 */
export function showQuestions(host, { booking, messages, audits, more = 0, api, action, again }) {
  const last = messages.at(-1), waits = !audits && !!last && !last.Answer;
  // The same text is one message, however often it is sent, as after an answer that got lost.
  const ids = /** @type {Map<string, string>} */ (new Map());
  const send = (/** @type {{ ID: string, Text?: string, Gone?: boolean }} */ message) => api("events/questions", { ...booking, ...message });
  const title = '<h3 tabindex="-1">Question about this booking</h3>';
  const write = (/** @type {boolean} */ back) => {
    host.innerHTML = title + messageList(messages) + form(audits, back);
    const written = host.querySelector("form"), field = /** @type {HTMLTextAreaElement} */ (written.elements.namedItem("Text"));
    written.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void action(async () => {
        const text = field.value.trim();
        if (!text) throw Error(audits ? "Enter your question." : "Enter your answer.");
        const id = ids.get(text) || crypto.randomUUID();
        ids.set(text, id);
        // Nothing is typed into what is on its way. What was refused stays, to be copied or written anew.
        field.readOnly = true;
        try {
          await send({ ID: id, Text: text });
          await again(audits ? "The question is sent." : "The answer is sent.");
        } catch (error) {
          field.readOnly = false;
          throw error;
        }
      });
    });
  };
  const rest = () => {
    if (waits) return write(false);
    host.innerHTML = title + messageList(messages) + '<div class="message-keys">' +
      (more ? '<button type="button" data-act="askedBooking">' + (audits ? "Next answer" : "Next question") + "</button>" : "") +
      key("write", audits ? (last ? "Ask another question" : "Ask a question") : "Add to the answer") +
      (last?.Mine ? key("gone", "Take back") : "") + "</div>";
  };
  /** @type {Record<string, () => unknown>} */
  const acts = {
    write() {
      write(true);
      host.querySelector("textarea").focus({ preventScroll: true });
      host.querySelector("form").scrollIntoView({ block: "nearest" });
    },
    back() {
      rest();
      /** @type {HTMLElement} */ (host.querySelector("h3")).focus({ preventScroll: true });
    },
    // Where somebody has written after it meanwhile, or the booking is gone, that is shown.
    gone: () => send({ ID: last.ID, Gone: true }).then(() => again(audits ? "The question is taken back." : "The answer is taken back."), (error) => {
      if (![404, 409].includes(error.status)) throw error;
      return again(error.message);
    }),
  };
  // No key does anything while a message is on its way.
  host.onclick = ({ target }) => {
    const name = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest("[data-question]"))?.dataset.question;
    if (name) void action(async () => acts[name]());
  };
  rest();
}
