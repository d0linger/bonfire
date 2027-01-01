// @ts-check
// What the cashbook's page and the comparison with the bank (bank-compare.js) both know: which bookings move money on an
// account, and what is told of a line of a statement along with the booking that is entered for it in a form of its own.
import { outgoing } from "./domain.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {import("./bank-lines.js").Kept & { Was: string }} Told a line as it stands now, with what it stood for before
 * @typedef {{ Account: string, File: string, Since: string, Until: string, Settled: Told[] }} Comparison what the server is told of lines of a statement (bank_comparisons.go)
 * @typedef {{ line: Told, says: Comparison, sent?: Comparison | null }} LineEntry a line while its form is open: plain data, which the form's draft keeps as well.
 *   line: still without that booking. says: that it stands for nothing else any more, if it is known by another mark too. sent: what was told, or null where
 *   nothing that was saved is the line's
 */

// The bookings that move money and can stand on a bank statement: not claims, openings, counted balances, prices or
// expenses paid privately.
const bankKinds = new Set("income expense refund deposit deposit-return transfer reimbursement card fee payout cashback presale supply skim return payment donation".split(" "));
// Those that move money from their account to another one (To), as the account balances count them.
const twoSided = new Set(["transfer", "return", "supply", "skim", "payout", "cashback"]);
/**
 * Whether a booking brings money onto the account. On a selected account, a booking between two accounts counts by the
 * side the account is on; without one a transfer brings none. Others count by their kind.
 * @param {Row} b @param {string} [account]
 */
export const bankInflow = (b, account) =>
  b.Kind === "transfer" || (!!account && twoSided.has(b.Kind)) ? !!account && b.Data.To === account : !outgoing(b);
/** Whether a booking can stand on the statement of the account, or of the bank where no accounts are kept. cash: one paid in cash too, which may be wrong. @param {Row} b @param {string} [account] */
export const onBank = (b, account, cash = false) =>
  bankKinds.has(b.Kind) && !b.Data.Retired && !!b.Data.Date && !!b.Data.Amount &&
  (account ? b.Data.Account === account || (twoSided.has(b.Kind) && b.Data.To === account) : b.Kind !== "transfer" && (cash || b.Data.Method !== "Bar"));
/** A booking's amount as the bank states it. @param {Row} row @param {string} account */
export const signed = (row, account) => (bankInflow(row, account) ? 1 : -1) * Number(row.Data.Amount);

/**
 * What the server is told of a line along with what its form saves, so that both are stored or neither: somebody else may have booked
 * the line meanwhile. Saved with another amount or account, or as several bookings, none of it is the line's.
 * @param {LineEntry} entering @param {Row[]} saved @returns {Comparison | null}
 */
export function toldWith({ line, says }, saved) {
  const made = saved.filter((row) => onBank(row, says.Account, true) && signed(row, says.Account) === line.Amount);
  return made.length === 1 ? { ...says, Settled: [...says.Settled, { ...line, Entry: made[0].ID }] } : null;
}
