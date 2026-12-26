// Invoice lines are entered as rows of quantity, description and unit price.
// The rows write the same text the form has always sent ("quantity |
// description | unit price" per line), so saving, checking and storing the
// lines stay exactly as they were; the editor only spares the typing of that
// syntax, sums the lines and fills the amount with the total.
import { amountInput, typedCents } from "./domain.js";
import { fillAmount } from "./amount-field.js";
import { lineCents } from "./positions.js";
import { interfaceLanguage, translatedIn } from "./document-text.js";

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// A line is quantity | description | unit price. The quantity ends at the
// first bar and the price starts after the last, so a description holding a
// bar of its own comes back whole, to be corrected at its field.
export function parsedLines(text) {
  return text
    .split(/\r?\n/)
    .filter((row) => row.trim())
    .map((row) => {
      const first = row.indexOf("|"), last = row.lastIndexOf("|");
      const [quantity, description, price] =
        first < 0 ? [row, "", ""] : first === last ? [row.slice(0, first), row.slice(first + 1), ""] : [row.slice(0, first), row.slice(first + 1, last), row.slice(last + 1)];
      const decimal = (number) => number.trim().replace(/^(\d+)\.(\d+)$/, "$1,$2");
      return { quantity: decimal(quantity), description: description.trim(), price: decimal(price) };
    });
}

function rowHTML(line, index) {
  return (
    "<tr>" +
    '<td data-label="Quantity"><input data-line="quantity" inputmode="decimal" aria-label="Quantity, line ' + (index + 1) + '" value="' + esc(line.quantity) + '"></td>' +
    '<td data-label="Description"><input data-line="description" maxlength="200" aria-label="Description, line ' + (index + 1) + '" value="' + esc(line.description) + '"></td>' +
    '<td data-label="Unit price"><input data-line="price" data-amount inputmode="decimal" aria-label="Unit price, line ' + (index + 1) + '" value="' + esc(line.price) + '"></td>' +
    '<td class="num" data-label="Amount" data-line-sum></td>' +
    '<td><button type="button" class="secondary" data-line-remove aria-label="Remove line ' + (index + 1) + '" title="Remove line ' + (index + 1) + '">×</button></td>' +
    "</tr>"
  );
}

// What the three fields of a row hold, as typed.
function lineTyped(row) {
  const typed = (part) => row.querySelector('[data-line="' + part + '"]').value;
  return { quantity: typed("quantity"), description: typed("description"), price: typed("price") };
}

function lineValue(row) {
  const { quantity, description, price } = lineTyped(row);
  return { quantity: quantity.trim(), description: description.trim(), price: price.trim() };
}

function lineCentsOf({ quantity, price }) {
  const matched = /^(\d{1,5})(?:[,.](\d{1,3}))?$/.exec(quantity);
  if (!matched || !price) return null;
  try {
    const QuantityMilli = Number(matched[1]) * 1000 + Number((matched[2] || "").padEnd(3, "0"));
    return lineCents({ QuantityMilli, UnitCents: typedCents(price) });
  } catch {
    return null;
  }
}

// The row inputs carry no name: only the "positions" text is sent and kept.
// Builds the editor next to the form's "positions" text, which it hides and
// keeps written. Called again after the text was filled or restored.
export function bindLineEditor(form) {
  const text = form?.elements.positions;
  if (!text) return;
  let host = form.querySelector(".line-editor");
  if (!host) {
    text.closest("label").hidden = true;
    text.closest("label").insertAdjacentHTML(
      "afterend",
      '<fieldset class="line-editor"><legend>Invoice line items (optional)</legend>' +
        '<table><thead><tr><th>Quantity</th><th>Description</th><th>Unit price</th><th class="num">Amount</th><th aria-label="Remove"></th></tr></thead><tbody></tbody>' +
        '<tfoot><tr><th colspan="3">Total of the lines</th><td class="num" data-line-total></td><td></td></tr></tfoot></table>' +
        '<button type="button" class="secondary" data-line-add>Add line</button></fieldset>',
    );
    host = form.querySelector(".line-editor");
    host.addEventListener("input", () => write(form));
    host.addEventListener("click", (event) => {
      const add = event.target.closest("[data-line-add]"), remove = event.target.closest("[data-line-remove]");
      if (!add && !remove) return;
      const body = host.querySelector("tbody");
      if (add) {
        body.insertAdjacentHTML("beforeend", rowHTML({ quantity: "1", description: "", price: "" }, body.rows.length));
        body.rows[body.rows.length - 1].querySelector('[data-line="description"]').focus();
      } else {
        const at = remove.closest("tr").sectionRowIndex, left = [...body.rows].map(lineTyped).filter((_, i) => i !== at);
        // Written anew, the rows below take over their new numbers.
        body.innerHTML = left.map(rowHTML).join("");
        (body.rows[Math.min(at, left.length - 1)]?.querySelector("input") || host.querySelector("[data-line-add]")).focus();
      }
      write(form);
    });
  }
  host.querySelector("tbody").innerHTML = parsedLines(text.value).map(rowHTML).join("");
  checkDescriptions(host);
  sums(form);
}

// The bar separates a line's parts, so a description says so at its field
// instead of being changed, also when a draft is read back.
function checkDescriptions(host) {
  watchLanguage();
  for (const input of host.querySelectorAll('[data-line="description"]'))
    input.setCustomValidity(input.value.includes("|") ? translatedIn(interfaceLanguage(), "A description cannot contain a vertical bar (|).") : "");
}

// A message already set stays in the language it was written in, so every
// editor writes its messages again when the interface language changes.
let languageWatched = false;
function watchLanguage() {
  if (languageWatched || typeof MutationObserver === "undefined") return;
  languageWatched = true;
  new MutationObserver(() => {
    for (const host of document.querySelectorAll(".line-editor")) checkDescriptions(host);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
}

function sums(form) {
  const host = form.querySelector(".line-editor");
  let total = 0, complete = true;
  for (const row of host.querySelectorAll("tbody tr")) {
    const value = lineCentsOf(lineValue(row));
    row.querySelector("[data-line-sum]").textContent = value == null ? "—" : "€ " + amountInput(value);
    if (value == null) complete = false;
    else total += value;
  }
  const count = host.querySelectorAll("tbody tr").length;
  host.querySelector("[data-line-total]").textContent = count ? "€ " + amountInput(total) : "—";
  return count && complete ? total : null;
}

function write(form) {
  const host = form.querySelector(".line-editor");
  checkDescriptions(host);
  const lines = [...host.querySelectorAll("tbody tr")].map(lineValue).filter((l) => l.quantity || l.description || l.price);
  form.elements.positions.value = lines.map((l) => l.quantity + " | " + l.description + " | " + l.price).join("\n");
  const total = sums(form);
  // The amount follows the lines once every line is complete.
  if (total != null && form.elements.amount) fillAmount(form.elements.amount, total);
}
