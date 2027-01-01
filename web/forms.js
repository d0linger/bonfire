// The parts forms and panels are drawn from, for the page and the scripts it loads on demand.
import { amountBox } from "./amount-field.js";
import { esc } from "./workplace.js";

// A list entry may say whose wording it is: true for a name the user chose,
// which no language rewords, "lead" when only the statement before the first
// middle dot is interface wording.
export const wording = (mine) =>
  mine === "lead" ? ' data-wording="lead"' : mine ? ' translate="no"' : "";
export const option = (v, t, mine) =>
  "<option" + wording(mine) + ' value="' + esc(v) + '">' + esc(t) + "</option>";
// A required control marks its label with a star drawn by the style sheet, so
// the label's text and name stay as they are; the control tells assistive
// technology itself.
const requiredControl = /^(?:<span class="amount-box">)?<(?:input|select|textarea)\b[^>]*\s(?:aria-)?required\b/;
export const label = (t, c) =>
  "<label>" + (requiredControl.test(c) ? '<span class="required-label">' + esc(t) + "</span>" : esc(t)) + c + "</label>";
export const field = (n, t, type = "text", req = false, value = "") =>
  label(
    t,
    '<input name="' +
      n +
      '" type="' +
      type +
      '" value="' +
      esc(value) +
      '" ' +
      (req ? "required" : "") +
      // A year of more digits is a typing error, which the browser then names.
      (type === "date" ? ' max="9999-12-31"' : "") +
      ">",
  );
export const amountField = (n, t, req = false, value = "") =>
  label(t, amountBox('name="' + n + '" placeholder="0,00" value="' + esc(value) + '"' + (req ? " required" : "")));
// A required choice keeps its empty entry, so the form names what is missing
// instead of the browser; aria-required marks it like a required input.
export const select = (n, t, choices, selected, required = false) =>
  label(
    t,
    '<select name="' +
      esc(n) +
      '" aria-label="' + esc(t) + '"' + (required ? ' aria-required="true"' : "") + ">" +
      choices
        .map(([v, l, mine]) =>
          selected !== undefined && v === selected
            ? "<option selected" + wording(mine) + ' value="' + esc(v) + '">' + esc(l) + "</option>"
            : option(v, l, mine),
        )
        .join("") +
      "</select>",
  );
export const button = (act, t, secondary = false) =>
  '<button type="button" data-act="' +
  act +
  '" class="' +
  (secondary ? "secondary" : "") +
  '">' +
  esc(t) +
  "</button>";
export const form = (id, inner, submit, secondaryAction = "", tone = "") =>
  '<form id="' +
  id +
  '"><div class="form">' +
  inner +
  '</div><div class="actions"><button' +
  (tone ? ' class="' + tone + '"' : "") +
  ">" +
  esc(submit) +
  "</button>" +
  secondaryAction +
  "</div></form>";
export const panel = (t, c) => "<section><h2>" + esc(t) + "</h2>" + c + "</section>";
export function popupForm(id, title, fields, submitLabel, primary = false) {
  return (
    '<button type="button"' +
    (primary ? "" : ' class="secondary"') +
    ' data-open-form="' +
    esc(id) +
    '" aria-haspopup="dialog">' +
    esc(title) +
    "</button><template>" +
    form(id, fields, submitLabel, button("cancel", "Cancel", true)) +
    "</template>"
  );
}
