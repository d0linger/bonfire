// @ts-check
// Fields for an amount of money. Several amounts can be added and subtracted
// where one is asked for, as in "12,50+7,90-2": the result shows while they
// are typed and takes their place once the field is left. An amount that can
// be read in two ways is asked about there, never guessed.
import { amountInput, eur, typedCents } from "./domain.js";

/**
 * An amount field for a label. The number pad of a touch screen has no plus,
 * so there the field has a key for it. Screen readers skip the key, and its
 * sign comes from the style sheet: as text it would join the field's label.
 * The fields in a table's rows go without: on a phone the key would take half
 * of their width and hide what is typed.
 * @param {string} attributes of the input @returns {string}
 */
export const amountBox = (attributes) =>
  '<span class="amount-box"><input data-amount inputmode="decimal" ' + attributes + ">" +
  '<button type="button" class="amount-plus" tabindex="-1" aria-hidden="true"></button></span>';

// One plain amount stays as it was typed.
const plain = /^\d{1,10}(?:[,.]\d{1,2})?$/;

/** @param {string} text as typed @returns {string} why it is no amount; empty when it is one, or nothing */
export function amountProblem(text) {
  try {
    if (text.trim()) typedCents(text);
    return "";
  } catch (error) {
    return error.message;
  }
}

/** The field of a form whose amount was refused with a message. @param {HTMLFormElement} form @param {string} message */
export const refusedAmount = (form, message) =>
  /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll("[data-amount]")]).find((input) => !input.disabled && amountProblem(input.value) === message) || null;

let notes = 0;
/**
 * The line below a field: the result of its sum, or what is wrong with it.
 * @param {HTMLInputElement} input @param {string} text @param {boolean} [wrong]
 */
function note(input, text, wrong = false) {
  const place = input.closest(".amount-box") || input;
  let line = /** @type {HTMLElement | null} */ (place.nextElementSibling);
  if (!line?.matches(".amount-note")) line = null;
  if (line && input.getAttribute("aria-describedby") === line.id) {
    input.removeAttribute("aria-describedby");
    input.removeAttribute("aria-invalid");
  }
  if (!text) return line?.remove();
  if (!line) {
    line = document.createElement("small");
    line.className = "amount-note";
    line.id = "amount-note-" + ++notes;
    // Inside a label it would become part of the field's name.
    line.setAttribute("aria-hidden", "true");
    place.after(line);
  }
  line.classList.toggle("wrong", wrong);
  line.textContent = text;
  line.dataset.of = input.value;
  if (wrong && !input.hasAttribute("aria-describedby")) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", line.id);
  }
}
// A field filled by something else meanwhile, such as counted denominations,
// loses the line about what was typed before.
function dropStaleNotes() {
  for (const line of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".amount-note"))) {
    const place = line.previousElementSibling;
    const input = /** @type {HTMLInputElement | null | undefined} */ (place?.matches("input") ? place : place?.querySelector("input"));
    if (input && input.value !== line.dataset.of) note(input, "");
  }
}

/** Watches every amount field of the page, also those drawn later. */
export function watchAmounts() {
  /** @param {Event} event */
  const field = (event) => /** @type {HTMLInputElement | null} */ (event.target instanceof HTMLInputElement && event.target.matches("[data-amount]") ? event.target : null);
  document.addEventListener("input", (event) => {
    // After every listener: one amount can fill another, as a line item does the total.
    setTimeout(dropStaleNotes);
    const input = field(event);
    if (!input) return;
    const text = input.value.trim();
    note(input, !text || plain.test(text) || amountProblem(text) ? "" : "= " + eur(typedCents(text)));
  });
  // Before every other listener, so all of them read the result.
  document.addEventListener("change", (event) => {
    setTimeout(dropStaleNotes);
    const input = field(event);
    if (!input) return;
    const text = input.value.trim(), problem = amountProblem(text);
    if (problem || !text || plain.test(text)) return note(input, problem, true);
    input.value = amountInput(typedCents(text));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    note(input, text + " = " + eur(typedCents(text)));
  }, true);
  /** @param {Event} event */
  const plus = (event) => event.target instanceof Element && event.target.closest(".amount-plus");
  // The field keeps the focus, and with it the number pad.
  document.addEventListener("mousedown", (event) => {
    if (plus(event)) event.preventDefault();
  });
  document.addEventListener("click", (event) => {
    const key = plus(event);
    if (!key) return;
    const input = /** @type {HTMLInputElement} */ (key.previousElementSibling);
    if (input.disabled || input.readOnly) return;
    input.focus();
    input.setRangeText("+", input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
