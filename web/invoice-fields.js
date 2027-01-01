// An incoming invoice fills in its own form, from the code for its transfer and the text of its PDF (receipt-code.js): for the
// person to compare, and never over something entered by hand. The line below the file says where it comes from.
import { interfaceLanguage, translatedIn } from "./document-text.js";
import { amountInput } from "./domain.js";
import { groupedIBAN, plainIBAN } from "./iban.js";
import { fillFromCode, stillHas, wholePhoto } from "./receipt-fields.js";
import { readInvoice } from "./receipt-photo.js";
import { icon } from "./workplace.js";

/** @typedef {import("./receipt-photo.js").Invoice} Invoice */

// A code writes names in capitals or without umlauts and accents at times.
const letters = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
const plainName = (name) =>
  String(name || "").toLowerCase().replace(/[äöüß]/g, (c) => letters[c]).normalize("NFD").replace(/[^\p{L}\p{M}\p{N}]|[\u0300-\u036f]/gu, "").replace(/ges(?:ellschaft)?mbh/, "gmbh");
/**
 * The contact an invoice comes from: the one whose account it names, by the contact itself or by an earlier invoice or
 * payment, or else the one of that name. None where it could be several.
 * @param {any[]} rows @param {Pick<Invoice, "iban" | "payee">} invoice
 * @returns {string} its ID
 */
export function issuerOf(rows, { iban, payee }) {
  const contacts = rows.filter((r) => r.Kind === "contact" && !r.Data.Retired), listed = new Set(contacts.map((r) => r.ID));
  const one = (list) => {
    const found = new Set(list.filter((id) => listed.has(id)));
    return found.size === 1 ? [...found][0] : "";
  };
  const name = plainName(payee);
  return (iban && one(rows.filter((r) => plainIBAN(r.Data.Fields?.iban) === iban).map((r) => (r.Kind === "contact" ? r.ID : r.Data.Contact)))) ||
    (name && one(contacts.filter((r) => plainName(r.Data.Label) === name).map((r) => r.ID))) || "";
}

const warning = (title, text) => '<p class="note warn">' + icon("TriangleAlert") + "<span><strong>" + title + "</strong> <span>" + text + "</span></span></p>";
/** Says where the values come from as long as one of them still stands, and what the invoice does not say alike. @param {HTMLFormElement} form */
export function showFromInvoice(form) {
  const box = form.querySelector(".from-invoice"), { elements } = form;
  if (!box) return;
  const { code, text, day, cents, differs = [], held = {} } = form.fromInvoice || {};
  // Typed over, a field is the person's, also if it says the same again later.
  for (const name of Object.keys(held)) if (elements[name].value !== held[name]) delete held[name];
  const stands = !!Object.keys(held).length || (!!day && elements.Date.value === day) || (!!cents && elements.amount.value === amountInput(cents));
  const says =
    (stands ? '<p class="note ok">' + icon("Check") + "<span>" + (code && text ? "Filled in from the payment code and the text of the invoice. Please compare."
      : code ? "Filled in from the payment code on the invoice. Please compare." : "Filled in from the text of the invoice. Please compare.") + "</span></p>" : "") +
    (differs.includes("iban") ? warning("The payment code and the text of the invoice name different accounts.", "Before paying, ask the recipient by a phone number already known, not by the one on the invoice.") : "") +
    (differs.includes("cents") ? warning("The payment code and the text of the invoice name different amounts.", "Enter the one that is right.") : "") +
    (differs.includes("number") ? warning("The payment code and the text of the invoice name different invoice numbers.", "Enter the one that is right.") : "");
  if (box.dataset.said === says) return;
  box.dataset.said = says;
  box.hidden = !says;
  box.innerHTML = says;
}

const fields = ["Label", "Reference", "field_due", "field_iban", "Contact"];
/**
 * Fills in what the files of an invoice say, and takes back what earlier ones had said.
 * @param {HTMLFormElement} form of an incoming invoice @param {File[]} files the photos of its pages or its PDF
 * @param {{ rows: any[], own: string[] }} books the entries, and the organization's own accounts
 */
export async function fillFromInvoice(form, files, { rows, own }) {
  const { invoice, till } = (files.length && (await readInvoice(files.map(wholePhoto), own))) || {};
  if (!stillHas(form, files)) return;
  const { elements } = form, before = form.fromInvoice?.held || {}, held = {}, issuer = invoice ? issuerOf(rows, invoice) : "";
  // One settled at a till says its day and amount like any receipt.
  let changed = fillFromCode(form, invoice ? { Printed: invoice.day, Amount: invoice.cents, invoice: true } : till || null);
  const says = !invoice ? {} : {
    Label: invoice.number && translatedIn(interfaceLanguage(), "Invoice") + " " + invoice.number,
    Reference: invoice.number, field_due: invoice.due, field_iban: groupedIBAN(invoice.iban), Contact: issuer,
  };
  for (const name of fields) {
    const input = elements[name], value = says[name] || "";
    // The list of contacts rests while a new one is being entered, and what was typed stays.
    if (!input || input.disabled || (input.value.trim() && input.value !== before[name])) continue;
    if (input.value !== value) {
      input.value = value;
      changed = true;
    }
    if (value && input.value === value) held[name] = value;
  }
  form.fromInvoice = invoice && { ...invoice, held, unknown: issuer ? "" : invoice.payee };
  showFromInvoice(form);
  // What the invoice says belongs to the entry like something typed: its draft keeps it.
  if (changed) elements.amount.dispatchEvent(new Event("input", { bubbles: true }));
}
