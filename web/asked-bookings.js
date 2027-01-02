// @ts-check
// Where a message about a booking waits for this account (server/booking_questions.go): for who keeps the books the
// question of an auditor, for an auditor the answer to their own until this browser has shown it.
import { verbatim } from "./i18n.js";
import { taskBody } from "./workplace.js";

/** @typedef {{ Event: string, Booking: string, Label: string, Last: string }} Asked Last: the message that waits */

const storeKey = (/** @type {string} */ user) => "bonfire-answers-read:" + user;
/** @param {string} user @returns {string[]} the answers this browser has shown */
function read(user) {
  try {
    const kept = JSON.parse(localStorage.getItem(storeKey(user)) || "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    // Unreadable, or a browser that keeps nothing: each answer counts as new.
    return [];
  }
}
/** @param {string} user @param {Asked[]} asked */
export function unreadAnswers(user, asked) {
  const shown = read(user);
  return asked.filter(({ Last }) => !shown.includes(Last));
}
/** Keeps that an answer was shown, as long as it is the last word on its booking. @param {string} user @param {Asked[]} asked @param {string} id */
export function answerShown(user, asked, id) {
  const shown = [...read(user), id];
  try {
    localStorage.setItem(storeKey(user), JSON.stringify(asked.map(({ Last }) => Last).filter((last) => shown.includes(last))));
  } catch {
    // It is shown as new once more.
  }
}

/** The overview's line of what waits, which opens the first of them. @param {Asked[]} asked @param {boolean} audits for an auditor */
export function askedLine(asked, audits) {
  const n = asked.length;
  if (!n) return "";
  const title = audits ? (n === 1 ? "1 answer to your questions" : n + " answers to your questions") : n === 1 ? "1 question of the auditors" : n + " questions of the auditors";
  const names = asked.slice(0, 3).map(({ Label }) => verbatim(Label)).join(", ");
  return '<button type="button" class="task" data-act="askedBooking" aria-haspopup="dialog">' + taskBody("MessageCircle", title, names + (n > 3 ? ", …" : "")) + "</button>";
}
