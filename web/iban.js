// The number of the account a payment goes to. BONFIRE keeps it in capitals
// without spaces and shows it in groups of four. The server checks the same
// (server/iban.go); both follow tests/iban-vectors.json.

// The IBAN length of each EEA country, from the SWIFT IBAN registry.
const lengths = {
  AT: 20, BE: 16, BG: 22, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GR: 27,
  HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MT: 31, NL: 18, NO: 15,
  PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24,
};

// As it is kept. Copied from an invoice, it often comes with its caption.
/** @param {unknown} value */
export const plainIBAN = (value) => String(value || "").replace(/\s+/g, "").toUpperCase().replace(/^(IBAN:?)+/, "");
/** @param {unknown} value */
export const groupedIBAN = (value) => plainIBAN(value).replace(/.{4}(?=.)/g, "$& ");

// Whether an account number can be an IBAN: two letters for the country, check
// digits from 02 to 98, the country's length where it is known here, and the
// check itself. For it the letters count from A = 10, and the number with its
// first four characters moved to the end leaves 1 modulo 97.
/** @param {unknown} value */
export function possibleIBAN(value) {
  const iban = plainIBAN(value);
  if (!/^[A-Z]{2}(?!00|01|99)\d{2}[A-Z0-9]{11,30}$/.test(iban) || iban.length !== (lengths[iban.slice(0, 2)] ?? iban.length)) return false;
  let rest = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) {
    const digits = c >= "A" ? String(c.charCodeAt(0) - 55) : c;
    for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}
/** Every account within the EEA that a line of text names, whole or in groups. @param {string} text */
export function ibansIn(text) {
  const found = new Set(), all = text.toUpperCase().replace(/(?<![A-Z\d])IBAN/g, " ");
  for (const { 1: country, index } of all.matchAll(/(?<![A-Z\d])([A-Z]{2})\s?\d\s?\d/g)) {
    // What follows it on the line, such as the bank's BIC, is cut off. Right at its end it would be part of another number.
    const [iban] = (lengths[country] && new RegExp("^(?:\\s*\\S){" + lengths[country] + "}(?![A-Z\\d])").exec(all.slice(index, index + 80))) || [];
    if (iban && possibleIBAN(iban)) found.add(plainIBAN(iban));
  }
  return [...found];
}
// Only an account within the EEA can be paid without its bank's BIC, which a
// payment code leaves out.
/** @param {unknown} value */
export const codeIBAN = (value) => plainIBAN(value).slice(0, 2) in lengths && possibleIBAN(value);
