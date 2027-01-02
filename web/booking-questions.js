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
  // One message, however often it is sent.
  const id = crypto.randomUUID();
  // Where it stands otherwise by now, as when the question was taken back, that is shown.
  const send = (/** @type {object} */ message, /** @type {string} */ done) =>
    api("events/questions", { ...booking, ...message }).then(() => again(done), (error) => {
      if (![404, 409].includes(error.status)) throw error;
      return again(error.message);
    });
  const title = '<h3 tabindex="-1">Question about this booking</h3>';
  const write = (/** @type {boolean} */ back) => {
    host.innerHTML = title + messageList(messages) + form(audits, back);
    const written = host.querySelector("form");
    written.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const text = /** @type {HTMLTextAreaElement} */ (written.elements.namedItem("Text")).value.trim();
      void action(async () => {
        if (!text) throw Error(audits ? "Enter your question." : "Enter your answer.");
        await send({ ID: id, Text: text }, audits ? "The question is sent." : "The answer is sent.");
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
  host.onclick = ({ target }) => {
    const name = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest("[data-question]"))?.dataset.question;
    if (name === "write") {
      write(true);
      host.querySelector("textarea").focus({ preventScroll: true });
      host.querySelector("form").scrollIntoView({ block: "nearest" });
    }
    if (name === "back") {
      rest();
      /** @type {HTMLElement} */ (host.querySelector("h3")).focus({ preventScroll: true });
    }
    if (name === "gone") void action(() => send({ ID: last.ID, Gone: true }, audits ? "The question is taken back." : "The answer is taken back."));
  };
  rest();
}
