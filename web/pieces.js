// Counting coins and notes: a line for each, with keys to add and take away,
// so that one hand is enough and the other can sort the coins.
import { denom, eur, totalPieces } from "./domain.js";
import { esc } from "./workplace.js";

// How many coins a full roll of the bank holds.
const roll = { 200: 25, 100: 25, 50: 40, 20: 40, 10: 40, 5: 50, 2: 50, 1: 50 };
const signed = (step) => (step < 0 ? "−" : "+") + Math.abs(step);

export function denominationFields() {
  const worth = (coin) => esc(eur(coin));
  // The keys are for pointer and touch; Tab goes from count to count.
  const key = (coin, step, title, text = signed(step)) =>
    '<button type="button" class="secondary" tabindex="-1" data-denomination="' + coin + '" data-step="' + step + '" aria-label="' + title + '">' + text + "</button>";
  const more = (coin, step) => key(coin, step, "Add " + step + " units at " + worth(coin));
  const full = (coin) => key(coin, roll[coin], "Roll " + signed(roll[coin]) + " at " + worth(coin), "<span>Roll <small>" + signed(roll[coin]) + "</small></span>");
  const line = (coin) =>
    '<div class="piece-row"><span class="piece-name"><strong>' + worth(coin) + '</strong><small data-piece="' + coin + '">' + worth(0) + "</small></span>" +
    key(coin, -1, "Take 1 away at " + worth(coin)) +
    '<input name="coin' + coin + '" aria-label="Quantity of ' + worth(coin) + '" min="0" max="1000000" inputmode="numeric" type="number" value="0" step="1">' +
    more(coin, 1) + more(coin, 5) + (roll[coin] ? full(coin) : more(coin, 10)) + "</div>";
  return (
    '<div class="count-pieces"><h3>Denominations</h3><div class="pieces">' + denom.map(line).join("") + "</div>" +
    '<div class="count-bar"><div class="count-last"><p>Last: <strong data-last-tap>–</strong><small data-awake hidden>Screen stays on</small></p>' +
    '<button type="button" class="secondary" data-undo-tap aria-disabled="true">Undo</button></div>' +
    '<p class="count-total">Counted amount <output id="count-total" aria-live="polite">' + worth(0) + "</output></p></div></div>"
  );
}

const countOf = (form, coin) => form.elements["coin" + coin];
// The keys pressed in a form, as long as its counts are as the last one left
// them: a number typed since is not undone along with it.
const taps = new WeakMap();
const countsOf = (form) => denom.map((coin) => countOf(form, coin).value).join();
function put(form, coin, count, list) {
  const input = countOf(form, coin);
  input.value = String(count);
  taps.set(form, { list, left: countsOf(form) });
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// Does what a key among the coins stands for; false for any other button.
export function tapPiece(b) {
  const form = b.form, list = taps.get(form)?.list || [];
  if (b.hasAttribute("data-undo-tap")) {
    const last = list.at(-1);
    if (last) put(form, last.coin, last.from, list.slice(0, -1));
    return true;
  }
  if (!b.dataset.denomination) return false;
  const coin = Number(b.dataset.denomination), step = Number(b.dataset.step), input = countOf(form, coin), count = Number(input.value) + step;
  if (!input.validity.valid || count > Number(input.max)) {
    input.focus();
    input.setCustomValidity("Enter a whole number up to 1,000,000.");
    input.reportValidity();
    input.setCustomValidity("");
  } else if (count >= 0) put(form, coin, count, [...list, { coin, from: input.value, step }]);
  return true;
}

// Shows what the counts come to and what the last key did. Answers the total,
// or null while a count is no whole number.
export function showPieces(form) {
  const pieces = {};
  let valid = true;
  for (const coin of denom) {
    const input = countOf(form, coin), right = input.validity.valid;
    valid = valid && right;
    pieces[coin] = Number(input.value || 0);
    form.querySelector('[data-piece="' + coin + '"]').textContent = right ? eur(coin * pieces[coin]) : "Check quantity";
  }
  const total = valid ? totalPieces(pieces) : null;
  form.querySelector("#count-total").textContent = valid ? eur(total) : "Check quantities";
  if (taps.get(form)?.left !== countsOf(form)) taps.delete(form);
  const last = taps.get(form)?.list.at(-1);
  form.querySelector("[data-last-tap]").textContent = !last ? "–" : eur(last.coin) + " · " + (last.step === roll[last.coin] ? "Roll " + signed(last.step) : signed(last.step));
  form.querySelector("[data-undo-tap]").setAttribute("aria-disabled", String(!last));
  return total;
}

// While coins are counted the phone's screen stays on, where its browser can do
// that. The line above the total says so for as long as it holds.
let counting = null,
  lock = null;
const say = () => {
  if (counting) counting.querySelector("[data-awake]").hidden = !lock;
};
async function hold() {
  if (!counting || lock || document.visibilityState !== "visible" || !navigator.wakeLock) return;
  let got;
  try {
    got = await navigator.wakeLock.request("screen");
  } catch {
    // A low battery or a setting of the phone refuses it.
    return;
  }
  // The counting may have ended while the browser was asked.
  if (!counting || lock) return void got.release();
  lock = got;
  // The browser lets go by itself once the page is out of sight.
  got.addEventListener("release", () => {
    if (lock === got) lock = null;
    say();
  });
  say();
}
// Coming back to the page asks for it again. A dialog says that it closed only
// after the next wallet's form may have opened in it, so the form itself is asked.
globalThis.document?.addEventListener("visibilitychange", hold);
globalThis.document?.addEventListener("close", () => {
  if (counting && !counting.closest("dialog[open]")) countingIn(counting, false);
}, true);

// on: coins are counted in this form now, not an amount entered.
export function countingIn(form, on) {
  if (on === (counting === form)) return;
  if (on) {
    counting = form;
    // The next wallet's form takes over what the one before holds.
    say();
    hold();
  } else {
    counting = null;
    lock?.release();
    lock = null;
  }
}
