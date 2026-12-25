// What an amount field makes of the text typed into it: the right cents, or a
// question or refusal, never a silent wrong amount.
import test from "node:test";
import assert from "node:assert/strict";
import { amountProblem } from "../web/amount-field.js";
import { amountInput, cents, typedCents } from "../web/domain.js";
import { parsedLines } from "../web/line-editor.js";
import { positions } from "../web/positions.js";

const refused = "Enter an amount in EUR with up to two decimal places.";
const below = "The amount comes out below zero. Check the signs.";
const unclear = (typed, whole) => '"' + typed + '" can be read in two ways. Write ' + whole + " for whole euros, or an amount with two decimal places.";
const table = [
  // One plain amount, as before.
  ["12", 1200], ["0", 0], ["0,29", 29], ["12,5", 1250], ["12.5", 1250], ["12,50", 1250], ["12.50", 1250], ["25.00", 2500],
  [" 12,50 ", 1250], ["007,50", 750], ["1234", 123400], ["1234,56", 123456], ["1234567890,12", 123456789012],
  // Copied from a bank statement or a price list.
  ["1.234,56", 123456], ["1,234.56", 123456], ["1 234,56", 123456], ["1\u00a0234,56", 123456], ["1\u202f234,56", 123456], ["12 345", 1234500],
  ["1.234.567", 123456700], ["1.234.567,8", 123456780], ["1,234,567.89", 123456789],
  ["€ 12,50", 1250], ["12,50 €", 1250], ["€12,50", 1250], ["12,50\u00a0€", 1250], ["EUR 12,50", 1250], ["12 Euro", 1200], ["+45,90", 4590],
  ["12,-", 1200], ["12.-", 1200], ["€ 12,–", 1200], ["12,--", 1200], ["1.234,-", 123400], ["1,234.-", 123400], ["1,234.- + 1.234,-", 246800],
  // Several amounts.
  ["12,50+7,90", 2040], ["12,50 + 7,90 - 2", 1840], ["12,50+7,90−2", 1840], ["1.234,56 + € 12,-", 124656], ["100-20,-", 8000], ["12,-+5", 1700],
  ["€ 12,50 + € 7,90", 2040], ["-5+12", 700], ["0,10+0,20", 30], ["5-5", 0],
  // Two readings: thousands, or a slip in the decimals.
  ["1.234", unclear("1.234", "1234")], ["1,234", unclear("1,234", "1234")], ["12,505", unclear("12,505", "12505")], ["12,50+1.000", unclear("1.000", "1000")],
  ["€ 25.000", unclear("25.000", "25000")],
  // No amount.
  ["-45,90", below], ["10-12", below],
  ["", refused], ["€", refused], ["abc", refused], ["0.125", refused], ["12,3456", refused], ["1234.567", refused], ["1.23,45", refused], ["1.234.56", refused],
  ["12,50 7,90", refused], ["12 50", refused], ["12,50+", refused], ["12,50++7", refused], ["12,-7", refused], ["2*3", refused], ["1e3", refused], ["12345678901", refused],
  ["1+".repeat(150) + "1", refused],
];

test("a typed amount gives its cents, a question or a refusal", () => {
  assert.ok(table.length >= 60);
  for (const [typed, expected] of table) {
    if (typeof expected === "number") assert.equal(typedCents(typed), expected, JSON.stringify(typed));
    else assert.throws(() => typedCents(typed), { message: expected }, JSON.stringify(typed));
    // The field says so where there is something to say.
    assert.equal(amountProblem(typed), typeof expected === "number" || !typed ? "" : expected, JSON.stringify(typed));
  }
});

test("every way of writing an amount keeps its cents, and sums add up to the cent", () => {
  const group = (n, by) => String(n).replace(/\B(?=(\d{3})+$)/g, by);
  for (let i = 0; i < 2000; i++) {
    const amounts = Array.from({ length: 1 + (i % 4) }, (_, k) => (i * 7919 + k * 104729 * (i + 1)) % 1_000_000_000);
    const written = amounts.map((n, k) => {
      const whole = Math.floor(n / 100), part = String(n % 100).padStart(2, "0");
      return [amountInput(n), whole + "." + part, group(whole, ".") + "," + part, group(whole, ",") + "." + part, group(whole, " ") + "," + part][(i + k) % 5];
    });
    assert.equal(typedCents(amounts.length > 1 ? written.join(i % 2 ? "+" : " + ") : written[0]), amounts.reduce((sum, n) => sum + n, 0), written.join(" + "));
    // An import file's cell is one plain amount, as before.
    assert.equal(cents(amountInput(amounts[0])), amounts[0]);
  }
  for (const cell of ["1.234,56", "12,-", "12+3", "€ 12", "1 234"]) assert.throws(() => cents(cell), { message: refused }, cell);
});

test("an invoice line takes its unit price as an amount field does", () => {
  assert.deepEqual(positions("2 | Tent | 1.234,50\n1,5 | Hours | 12+3"), [
    { Description: "Tent", QuantityMilli: 2000, UnitCents: 123450 },
    { Description: "Hours", QuantityMilli: 1500, UnitCents: 1500 },
  ]);
  // A draft from before is shown with a comma; thousands keep their dots.
  assert.deepEqual(parsedLines("1.5 | Hours | 12.50\n1 | Tent | 1.234,50").map((l) => [l.quantity, l.price]), [["1,5", "12,50"], ["1", "1.234,50"]]);
});
