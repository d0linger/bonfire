// @ts-check
// The order of the cashbook's list: by the column whose heading was pressed, the newest booking first where that leaves
// two alike.
import { byName } from "./domain.js";

/** @typedef {import("./domain.js").Row} Row */
/** @typedef {"date" | "number" | "name" | "partner" | "in" | "out"} Column */
/** @typedef {{ by: Column, down: boolean }} Order */

/** @type {Order} */
export const newestFirst = { by: "date", down: true };
// What is looked for stands on top: the newest, the highest amount, a name from A on.
const upwards = new Set(["name", "partner"]);
/** A heading pressed: its column, or the other way round where the list has that order already. @param {Order} order @param {Column} by @returns {Order} */
export const pressed = (order, by) => ({ by, down: order.by === by ? !order.down : !upwards.has(by) });
/** The date alone turned round, as the menu does where the list has no headings. @param {Order} order @returns {Order} */
export const turned = (order) => ({ by: "date", down: !isNewestFirst(order) });
/** @param {Order} order */
export const isNewestFirst = ({ by, down }) => by === "date" && down;

/**
 * @param {Row[]} rows by their date, the oldest first
 * @param {Order} order
 * @param {(row: Row, by: Column) => string | number | null | undefined} value what a booking has in a column
 * @returns {Row[]} those with nothing in that column last, whichever way it is sorted
 */
export function inOrder(rows, { by, down }, value) {
  const newest = [...rows].reverse();
  if (by === "date") return down ? newest : [...rows];
  const all = newest.map((row) => ({ row, has: value(row, by) })), empty = (/** @type {{ has: unknown }} */ { has }) => has == null || has === "";
  const compare = (/** @type {any} */ a, /** @type {any} */ b) => (typeof a === "number" && typeof b === "number" ? a - b : byName(String(a), String(b)));
  return [...all.filter((one) => !empty(one)).sort((a, b) => (down ? compare(b.has, a.has) : compare(a.has, b.has))), ...all.filter(empty)].map(({ row }) => row);
}
