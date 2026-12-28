// Paying an incoming invoice with a banking app: the code it scans, the same
// details to read, and whether the account is the one paid before. BONFIRE
// moves no money; the transfer is released in the banking app.
import { eur } from "./domain.js";
import { epcPayload, epcPNG } from "./epc.js";
import { groupedIBAN, possibleIBAN } from "./iban.js";
import { dat, esc, icon, own } from "./workplace.js";

/** @typedef {{ name: string, iban: string, cents: number, reference: string }} Transfer */
/** @typedef {{ iban: string, date: string }} LastTransfer */

// What still keeps the code away. An account outside the EEA, or a purpose a
// code cannot hold, gets none.
/** @param {Transfer} pay */
const hint = (pay) =>
  !pay.name ? "For a code to scan, choose the recipient as the contact or enter the invoice issuer."
  : !pay.iban ? "For a code to scan, enter the IBAN from the invoice."
  : !possibleIBAN(pay.iban) ? "The IBAN is not complete yet or has a typing error."
  : !pay.cents ? "For a code to scan, enter the amount."
  : "This transfer cannot be put into a code. Enter it in the banking app by hand.";

// The parts around the field for the account: the code, what it says, and what
// to do next.
/** @param {Transfer} pay */
export function payBox(pay) {
  const code = epcPayload(pay);
  const row = (title, markup) => (markup ? "<dt>" + title + "</dt><dd>" + markup + "</dd>" : "");
  return {
    picture: code && '<img src="data:image/png;base64,' + epcPNG(code) + '" alt="Payment code for the banking app">',
    facts: "<h3>Pay with the banking app</h3><dl>" + row("Recipient", own(pay.name)) + row("Amount", pay.cents ? eur(pay.cents) : "") + row("Purpose of payment", own(pay.reference)) + "</dl>",
    hint: code ? "BONFIRE moves no money: release the transfer in the banking app, then save this entry." : hint(pay),
  };
}

// Whether the account is the one the last payment to this contact went to. A
// changed account is how a forged invoice shows. last is null where it could
// not be asked for.
/** @param {string} iban @param {LastTransfer | null} last */
export function payCheck(iban, last) {
  if (!possibleIBAN(iban)) return "";
  if (!last) return "<p>The last payment could not be looked up. Compare the IBAN with an earlier invoice.</p>";
  if (!last.iban) return "<p>No earlier payment to compare the IBAN with.</p>";
  if (last.iban === iban) return "<p>Same IBAN as in the last payment on " + esc(dat(last.date)) + ".</p>";
  return '<div class="note warn">' + icon("TriangleAlert") + "<div><strong>The IBAN differs from the last payment</strong><dl><dt>Payment on " + esc(dat(last.date)) + "</dt><dd>" + esc(groupedIBAN(last.iban)) +
    "</dd><dt>This invoice</dt><dd>" + esc(groupedIBAN(iban)) + "</dd></dl><p>Before paying, ask the recipient by a phone number already known, not by the one on the invoice.</p></div></div>";
}
