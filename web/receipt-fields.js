// Day and amount of a booking from the code of its receipt (receipt-code.js).
// They are filled in for the person to check, never over something entered by
// hand; the line below the amount tells where they come from as long as the
// fields still say the same.
import { fillAmount } from "./amount-field.js";
import { amountInput } from "./domain.js";
import { readCode } from "./receipt-photo.js";
import { dat, esc, icon } from "./workplace.js";

/** @typedef {import("./receipt-photo.js").TillCode} TillCode */

/** Whether a field takes a day. @param {HTMLInputElement} field @param {string} day */
export const takesDay = (field, day) => (!field.min || day >= field.min) && (!field.max || day <= field.max);

// What a form knows of its receipt's code: the day in it, the cents, and the day the form had without it. An invoice says
// itself where they come from (invoice-fields.js).
const said = (code, start) => ({ start, day: code?.Printed?.slice(0, 10) || "", cents: code?.Amount || 0, invoice: !!code?.invoice });

/** @param {HTMLFormElement} form */
export function showFromCode(form) {
  const { Date: date, amount } = form.elements;
  if (!amount || !date) return;
  const { day, cents, invoice } = form.fromCode || {}, outside = !!day && !takesDay(date, day), dayStands = !!day && date.value === day, amountStands = !!cents && amount.value === amountInput(cents);
  const from = invoice ? "" : dayStands && amountStands ? "Day and amount from the code on the receipt" : amountStands ? "Amount from the code on the receipt" : dayStands ? "Day from the code on the receipt" : "";
  const says = (from && icon("QrCode") + "<span>" + from + "</span>") + (outside ? '<span class="outside">' + esc("The receipt is from " + dat(day) + ", outside this fiscal year.") + "</span>" : "");
  const label = amount.closest("label"), line = label.querySelector(".from-code");
  if ((line?.dataset.said || "") === says) return;
  line?.remove();
  const others = (amount.getAttribute("aria-describedby") || "").split(" ").filter((id) => id && id !== "from-code");
  if (says) {
    // Inside the label it would become part of the field's name.
    label.insertAdjacentHTML("beforeend", '<small class="from-code" id="from-code" aria-hidden="true">' + says + "</small>");
    label.lastElementChild.dataset.said = says;
    others.push("from-code");
  }
  if (others.length) amount.setAttribute("aria-describedby", others.join(" "));
  else amount.removeAttribute("aria-describedby");
}

/** An entry left before and opened again keeps its values; only where they came from is told anew. @param {HTMLFormElement} form @param {TillCode} code */
export function knowCode(form, code) {
  // A receipt on its way to a booking entered before has no day of its own.
  form.fromCode = said(code, form.elements.Date?.value);
  showFromCode(form);
}

/**
 * Fills in what a code says, and takes back what an earlier one had said. A day or an amount entered by hand is marked at the form.
 * @param {HTMLFormElement} form of a booking @param {(TillCode & { invoice?: boolean }) | null} code
 * @returns {boolean} whether a field has changed
 */
export function fillFromCode(form, code) {
  const { Date: date, amount } = form.elements, { cents, start = date.value } = form.fromCode || {}, before = date.value + "/" + amount.value;
  const next = (form.fromCode = said(code, start));
  if (!form.dataset.dayTyped) date.value = next.day && takesDay(date, next.day) ? next.day : start;
  // One worked out from other fields, such as counted denominations, stays, and so does one typed by hand, whatever it says.
  if (!amount.readOnly && !amount.disabled && (!amount.value.trim() || (!form.dataset.amountTyped && cents && amount.value === amountInput(cents)))) {
    delete form.dataset.amountTyped;
    fillAmount(amount, next.cents || null);
    // Whoever is about to type it writes over it.
    if (document.activeElement === amount) amount.select();
  }
  showFromCode(form);
  return before !== date.value + "/" + amount.value;
}

// A receipt cut out of its photo has the code of that photo, which shows it better.
const cutFrom = new WeakMap();
/** @param {File} file @returns {File} */
export const wholePhoto = (file) => cutFrom.get(file) || file;
/** @param {File} photo @param {File} cut */
export const sameReceipt = (photo, cut) => void cutFrom.set(cut, wholePhoto(photo));
// A photo is looked at once, also when the booking gets another type meanwhile.
const known = new WeakMap();
/** @param {File} file @returns {ReturnType<typeof readCode>} */
function codeOf(file) {
  const photo = wholePhoto(file);
  if (!known.has(photo)) known.set(photo, readCode(photo));
  return known.get(photo);
}
/**
 * Whether a form still waits for what its files say: others may have been chosen meanwhile, the booking may have another
 * type by now or be on its way to the server.
 * @param {HTMLFormElement} form @param {File[]} files
 */
export function stillHas(form, files) {
  const { file } = form.elements;
  return form.isConnected && !form.inert && (!file || (file.files.length === files.length && files.every((one, i) => file.files[i] === one)));
}
/**
 * The same from the photos chosen for a new booking: pages of one receipt, with one code among them.
 * @param {HTMLFormElement} form
 */
export async function fillFromPhotos(form) {
  const { amount, Date: date, file } = form.elements, photos = [...file.files], found = new Map();
  if (!amount || date?.type !== "date") return;
  for (const photo of photos) {
    const code = photo.type.startsWith("image/") && (await codeOf(photo));
    if (code) found.set(code.Text, code);
  }
  // What an invoice had filled in goes along to another type, unless a receipt says otherwise.
  if (!stillHas(form, photos) || (!found.size && form.fromCode?.invoice)) return;
  // What the photo says belongs to the entry like something typed: its draft keeps it.
  if (fillFromCode(form, found.size === 1 ? [...found.values()][0] : null)) amount.dispatchEvent(new Event("input", { bubbles: true }));
}
