import { sourceText, verbatim } from "./i18n.js";

// What goes along with an entry through a type that has no field for it: a new
// contact, where there is one, and the choice to keep a photo's resolution. A
// form without these fields holds them for the next that has them; one that asks
// for nothing but the booking of a waiting receipt holds all that was typed.
export const travelling = (values) => [...values].filter(([name, value]) => (name === "fullPhoto" ? value : name.startsWith("newContact") && values.get("newContact")));
export function hold(form, values) {
  form.heldValues = "holdsAll" in form.dataset ? [...values] : travelling(values).filter(([name]) => !form.elements.namedItem(name));
}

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
  for (const [name, value] of form.heldValues || []) if (!values.has(name)) values.set(name, value);
  return values;
}

export function restoreValues(form, values) {
  hold(form, values);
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
    // A choice among buttons is captioned by its group, each by its own text.
    const buttons = [...form.querySelectorAll('input[type="radio"]')].filter((button) => button.name === name);
    if (buttons.length) {
      const said = (chosen) => {
        const label = buttons.find((button) => (chosen === undefined ? button.checked : button.value === chosen))?.closest("label");
        return label ? sourceText(label.querySelector(".pick-text") || label, true).trim() : "—";
      };
      changes.push({ caption: sourceText(buttons[0].closest("fieldset")?.querySelector("legend")).trim() || name, saved: said(), proposed: said(value) });
      continue;
    }
    if (!input?.labels?.length) continue;
    // Captions and options are read as written, not as translated on the page.
    // A checkbox stands before its caption, a field after it.
    const ticked = input.type === "checkbox", label = input.labels[0];
    const caption = sourceText(ticked ? label.lastChild : label.firstChild).trim() || name;
    // What the person typed is shown as written. A list entry keeps the marking it has in its list.
    const display = v => {
      if (ticked) return v ? "On" : "Off";
      if (!input.options) return v ? verbatim(String(v)) : "—";
      return sourceText([...input.options].find(o => o.value === v), true).trim() || "—";
    };
    changes.push({ caption, saved: display(ticked ? input.checked : input.value), proposed: display(value) });
  }
  return changes;
}
