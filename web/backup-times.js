// @ts-check
// When backups are made at fixed times: days of the week and a time. The worker reads a cron expression
// (server/backup_worker.go); it is only shown where days and a time cannot say the same.
import { esc } from "./shared.js";

/** Monday first, each with its number in the expression. @type {[day: number, short: string, long: string][]} */
export const weekdays = [[1, "Mo", "Monday"], [2, "Tu", "Tuesday"], [3, "We", "Wednesday"], [4, "Th", "Thursday"], [5, "Fr", "Friday"], [6, "Sa", "Saturday"], [0, "Su", "Sunday"]];

/** @typedef {{ days: number[], time: string }} Times */
const two = (/** @type {string} */ n) => n.padStart(2, "0"), any = (/** @type {string | undefined} */ part) => part === "*" || part === "?";
/**
 * The days and the time an expression stands for.
 * @param {string} cron @returns {Times | null} null for one that says something else
 */
export function timesOf(cron) {
  const [minute = "", hour = "", date, month, days = "", ...more] = cron.trim().split(/\s+/);
  if (more.length || !/^[0-5]?\d$/.test(minute) || !/^([01]?\d|2[0-3])$/.test(hour) || !any(date) || !any(month)) return null;
  const chosen = new Set();
  for (const part of any(days) ? ["0-6"] : days.split(",")) {
    const [, from, to = from] = /^([0-6])(?:-([0-6]))?$/.exec(part) || [];
    if (from === undefined || to < from) return null;
    for (let day = Number(from); day <= Number(to); day++) chosen.add(day);
  }
  return { days: weekdays.map(([day]) => day).filter((day) => chosen.has(day)), time: two(hour) + ":" + two(minute) };
}
/** @param {Times} times at least one day, and the time as a time field has it */
export const cronOf = ({ days, time }) =>
  Number(time.slice(3, 5)) + " " + Number(time.slice(0, 2)) + " * * " + (days.length === 7 ? "*" : [...days].sort((a, b) => a - b).join(","));
/** A schedule in a few words, as markup. @param {string} cron */
export function timesText(cron) {
  const times = timesOf(cron);
  if (!times) return esc(cron);
  const short = weekdays.filter(([day]) => times.days.includes(day)).map(([, name]) => "<span>" + name + "</span>").join(", ");
  return (times.days.length === 7 ? "<span>Every day</span>" : short) + " <span>" + esc("at " + times.time) + "</span>";
}
/** The name of a day, such as 2027-01-11. @param {string} iso */
export const weekdayOf = (iso) => weekdays.find(([day]) => day === new Date(iso).getUTCDay())?.[2] || "";

/**
 * The fields of a schedule's form: days to tap and a time, and the expression for the rest. Each part belongs to a choice
 * above it, which says what is shown and sent.
 * @param {string} cron what is set now
 */
export function timesFields(cron) {
  // Nothing chosen yet: every night, at an hour that no change of the clocks leaves out.
  const { days, time } = timesOf(cron) || { days: weekdays.map(([day]) => day), time: "03:00" };
  return '<div data-part="when:times"><fieldset class="bk-days"><legend class="visually-hidden">Days</legend>' +
    weekdays.map(([day, short, long]) =>
      '<label><input type="checkbox" name="day" value="' + day + '" aria-label="' + long + '"' + (days.includes(day) ? " checked" : "") + '><span aria-hidden="true">' + short + "</span></label>").join("") +
    '</fieldset><div class="bk-at"><span aria-hidden="true">at</span><input type="time" name="time" aria-label="Time" required value="' + time + '"><span aria-hidden="true">hrs</span></div>' +
    '<p class="muted" data-gap hidden>When the clocks go forward in March, this time does not exist: that run is left out.</p></div>' +
    '<label data-part="when:formula">Schedule (Cron)<input name="cron" required value="' + esc(cron) + '" placeholder="0 3 * * *"></label>';
}
/**
 * Whether the days and the time can be saved, and what is worth knowing of them.
 * @param {HTMLFormElement} form @param {string} missing what the browser says while no day is chosen
 */
export function checkTimes(form, missing) {
  const boxes = /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll("[name=day]")]), time = /** @type {HTMLInputElement} */ (form.elements.namedItem("time"));
  boxes[0].setCustomValidity(boxes.some((box) => box.checked) ? "" : missing);
  /** @type {HTMLElement} */ (form.querySelector("[data-gap]")).hidden = !time.value.startsWith("02:");
}
/** What the form stands for, as the worker reads it. @param {FormData} given */
export function cronGiven(given) {
  const when = given.get("when");
  return when === "times" ? cronOf({ days: given.getAll("day").map(Number), time: String(given.get("time")) }) : when === "formula" ? String(given.get("cron") || "").trim() : "";
}
