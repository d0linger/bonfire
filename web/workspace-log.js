// @ts-check
// A line of a workspace's own log: when, who and what, such as
// "05/01/2027, 19:42:10 · leitung · Reversal · Pump · € 118,80".
import { clockTime, eur } from "./domain.js";
import { verbatim } from "./i18n.js";
import { esc } from "./workplace.js";

/**
 * @typedef {{ at: string, username: string, action: string, reversed?: boolean, label?: string, cents?: number, device?: string,
 *   local_time?: string, source_device?: string, base_revision?: number }} LogRow a booking's line is given in parts
 */
/** @param {LogRow} row */
export function logLine(row) {
  const what = row.cents === undefined ? [esc(row.action)]
    : [row.reversed ? "Reversal" : "Booking", esc(verbatim(row.label)), eur(row.cents)];
  return "<p>" + [...(row.at ? [esc(clockTime(row.at, true))] : []), esc(verbatim(row.username)), ...what].join(" · ") +
    (row.device ? "<br>Recording device " + esc(verbatim(row.device)) : "") +
    (row.local_time ? " · Device time " + esc(clockTime(row.local_time, true)) : "") +
    (row.source_device ? " · Source device " + esc(verbatim(row.source_device)) + " · Original revision " + esc(row.base_revision) : "") +
    "</p>";
}
