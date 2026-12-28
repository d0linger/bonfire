import { sourceText, unframed, verbatim } from "./i18n.js";

// The fields of a new contact in an entry's values, none when there is none. A
// form whose type shows no contact holds them for the next that does.
export const newContactIn = (values) => (values.get("newContact") ? [...values].filter(([name]) => name.startsWith("newContact")) : []);

// Only the current tab holds these values. Rebuild from the authorized form
// after sign-in, so removed fields and revoked options cannot be restored.
export function recordValues(form) {
  const values = new Map();
  for (const input of form.elements) {
    if (!input.name || ["file", "hidden", "password"].includes(input.type)) continue;
    if (input.type === "radio" && !input.checked) continue;
    values.set(input.name, input.type === "checkbox" ? input.checked : input.value);
  }
  // A contact a copied booking carries unseen is one of its values, so a
  // change to it is a change of the entry.
  if (form.dataset.copiedContact && !form.elements.namedItem("Contact")) values.set("copiedContact", form.dataset.copiedContact);
  for (const [name, value] of form.heldContact || []) values.set(name, value);
  return values;
}

export function restoreValues(form, values) {
  if (!form.elements.namedItem("newContact")) form.heldContact = newContactIn(values);
  for (const input of form.elements) {
    if (!values.has(input.name) || input.type === "hidden" || input.type === "file") continue;
    const value = values.get(input.name);
    if (input.type === "checkbox") input.checked = value;
    else if (input.type === "radio") input.checked = input.value === value;
    else if (input.tagName !== "SELECT" || [...input.options].some(o => o.value === value && !o.disabled)) input.value = value;
  }
}

export function correctionDifferences(form, original, proposed) {
  const changes = [];
  for (const [name, value] of proposed) {
    if (original.get(name) === value) continue;
    const input = form.elements.namedItem(name);
    if (!input?.labels?.length) continue;
    // Captions and options are read as written, not as translated on the page.
    // A checkbox stands before its caption, a field after it.
    const ticked = input.type === "checkbox", label = input.labels[0];
    const caption = sourceText(ticked ? label.lastChild : label.firstChild).trim() || name;
    // What the person typed is shown as written. A list entry keeps the marking it has in its list.
    const display = v => {
      if (ticked) return v ? "On" : "Off";
      if (!input.options) return v ? verbatim(String(v)) : "—";
      const option = [...input.options].find(o => o.value === v);
      const text = sourceText(option, true).trim();
      return !text ? "—" : option.getAttribute("translate") === "no" ? verbatim(unframed(text)) : text;
    };
    changes.push({ caption, saved: display(ticked ? input.checked : input.value), proposed: display(value) });
  }
  return changes;
}
