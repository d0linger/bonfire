// @ts-check
// An expense whose original is gone gets a substitute receipt, made from the booking to be printed and signed, or a word on
// why it needs none (server/own_receipts.go). Here is how that stands in the details of its booking: the two ways while its
// receipt is missing, the one question either of them asks, and what was stated.
import { clockTime, dat, esc, icon, interfaceLanguage, own, translatedIn, verbatim } from "./shared.js";

/** @typedef {{ Proof: "own" | "none", Reason: string, By: string, At: string }} Stated */
/** @typedef {{ number?: number, organization: string, amount: string, date: string, payee: string, purpose: string, reason: string }} Sheet what stands on a substitute receipt */

const line = (/** @type {string} */ title, /** @type {string} */ value) => "<div><dt>" + title + "</dt><dd>" + value + "</dd></div>";
/** The sheet as it is printed (cash-slip.js). @param {Sheet} sheet */
export const ownSheet = ({ number, organization, amount, date, payee, purpose, reason }) =>
  '<div class="own-sheet"><p class="own-sheet-head"><strong>Substitute receipt</strong>' + (number ? "<span>" + esc("for receipt No. " + number) + "</span>" : "") + "</p>" +
  (organization && "<p>" + own(organization) + "</p>") +
  "<dl>" + line("Amount", "<strong>" + esc(amount) + "</strong>") + line("Date", esc(dat(date))) + line("Paid to", own(payee)) + line("What for", own(purpose)) + line("Why no original", own(reason)) + "</dl>" +
  '<p class="own-sign"><span>Signature</span><span>Date</span></p></div>';

/** What was stated, as whoever reads the books sees it. @param {Stated} stated @param {Sheet} sheet */
export function ownCard({ Proof, Reason, By, At }, sheet) {
  const day = clockTime(At).slice(0, 10);
  return Proof === "own"
    ? '<div class="own-head">' + icon("FilePen") + '<div><h4 tabindex="-1">Substitute receipt</h4><p>' + esc("Issued on " + day + " by " + verbatim(By) + ", because the original is missing") + "</p></div></div>" + ownSheet(sheet)
    : '<div class="own-head">' + icon("FileMinus") + '<div><h4 tabindex="-1">No receipt needed</h4><p class="own-reason">' + own(Reason) + "</p><p>" + esc("Stated on " + day + " by " + verbatim(By)) + "</p></div></div>";
}

const key = (/** @type {string} */ name, /** @type {string} */ text, look = "secondary") => '<button type="button"' + (look && ' class="' + look + '"') + ' data-own="' + name + '">' + text + "</button>";
// What either way asks, with what mostly is the answer.
const questions = {
  own: {
    title: "Substitute receipt", hint: "BONFIRE makes it from the booking. You print it and sign it.", ask: "Why is there no original?",
    answers: ["Receipt lost", "None was handed out", "No longer readable"], act: "Create substitute receipt", done: "The substitute receipt is ready. Print it and sign it.",
  },
  none: {
    title: "No receipt needed", hint: "Whoever checks the books sees the reason beside the booking.", ask: "Why is none needed?",
    answers: ["Bank charges", "Tax on the account", "Shown on the bank statement"], act: "Save", done: "Noted: this booking needs no receipt.",
  },
};
const ways =
  '<p><span>Is the original gone?</span> ' + key("own", "Make a substitute receipt", "text-button") + "</p>" +
  "<p><span>Bank charges or the like?</span> " + key("none", "No receipt needed", "text-button") + "</p>";

/** @param {"own" | "none"} proof @param {string} reason one given before */
function question(proof, reason) {
  const { title, hint, ask, answers, act } = questions[proof];
  return '<form><h4 tabindex="-1">' + title + "</h4><p>" + hint + "</p><label>" + ask + '<input name="Reason" required minlength="3" maxlength="200" autocomplete="off" value="' + esc(reason) + '"></label>' +
    '<div class="own-answers">' + answers.map((answer) => '<button type="button" class="preset" data-own-answer="' + answer + '">' + answer + "</button>").join("") + "</div>" +
    '<div class="actions"><button>' + (reason ? "Save" : act) + "</button>" + key("back", "Cancel") + "</div></form>";
}

/**
 * Shows in a booking's details what stands in for its receipt, or how to get there.
 * @param {HTMLElement} host
 * @param {{ booking: { Event: string, Booking: string }, stated: Stated | undefined, sheet: Sheet, may: boolean, filed: boolean,
 *   api: (path: string, body: object) => Promise<any>, action: (work: () => unknown) => Promise<void>, confirm: (title: string, body: string, act: string) => Promise<boolean>,
 *   print: () => unknown, again: (said?: string) => Promise<void> }} page may: whether this account may change it. filed: whether the booking has a file as well
 *   again: reads the records and shows the details as they are now
 */
export function showOwnReceipt(host, { booking, stated, sheet, may, filed, api, action, confirm, print, again }) {
  const rest = () => {
    host.classList.toggle("own-card", !!stated);
    host.innerHTML = !stated ? ways : ownCard(stated, sheet) +
      (stated.Proof === "own" && may && !filed ? "<p>Print it, sign it and keep it with the receipts. You can also attach a photo of it.</p>" : "") +
      '<div class="actions">' + (stated.Proof === "own" ? key("print", "Print") : "") + (may ? key("change", "Change reason") + key("drop", stated.Proof === "own" ? "Remove" : "Receipt needed after all") : "") + "</div>";
  };
  // Where it stands otherwise by now, as when someone else has dealt with it, that is shown. The server knows it by the time
  // of what is shown here.
  const state = (/** @type {string} */ Proof, /** @type {string} */ Reason, /** @type {string} */ said) =>
    api("events/own-receipt", { ...booking, Proof, Reason, Was: stated?.At || null }).then(() => again(said), (error) => {
      if (![404, 409].includes(error.status)) throw error;
      return again(error.message);
    });
  const ask = (/** @type {"own" | "none"} */ proof) => {
    host.classList.add("own-card");
    host.innerHTML = question(proof, stated?.Proof === proof ? stated.Reason : "");
    const form = host.querySelector("form"), reason = /** @type {HTMLInputElement} */ (form.elements.namedItem("Reason"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void action(() => state(proof, reason.value.trim(), stated ? "The reason is changed." : questions[proof].done));
    });
    // Not the field: on a phone its keyboard would cover the answers.
    form.querySelector("h4").focus({ preventScroll: true });
    form.scrollIntoView({ block: "nearest" });
  };
  /** @type {Record<string, () => unknown>} */
  const acts = {
    own: () => ask("own"),
    none: () => ask("none"),
    change: () => ask(stated.Proof),
    back() {
      rest();
      /** @type {HTMLElement} */ (host.querySelector("h4, button")).focus({ preventScroll: true });
    },
    print: () => action(print),
    drop: () => action(async () => {
      if (stated.Proof === "own" && !(await confirm("Remove the substitute receipt?", "<p>The booking is without a receipt again. Nothing else changes.</p>", "Remove"))) return;
      await state("", "", stated.Proof === "own" ? "The substitute receipt is removed." : "The receipt is missing again.");
    }),
  };
  host.addEventListener("click", ({ target }) => {
    const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest("[data-own], [data-own-answer]"));
    if (!button) return;
    if (button.dataset.own) return void acts[button.dataset.own]();
    // It is stored as it is read here.
    const reason = host.querySelector("input");
    reason.value = translatedIn(interfaceLanguage(), button.dataset.ownAnswer);
    reason.focus({ preventScroll: true });
  });
  rest();
}
