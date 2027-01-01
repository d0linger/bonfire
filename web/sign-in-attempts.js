// @ts-check
// What a person is told of refused attempts to sign in as them (server/sign_ins.go): on the overview after the next
// sign-in, and on the account's own page.
import { clockTime, today } from "./domain.js";
import { spokenDay } from "./document-text.js";
import { verbatim } from "./i18n.js";

/**
 * Until: the last attempt told of, for "That was me". Many: a hundred and more. Alike: whether the same was wrong each time. Known: how many had
 * the right password. Devices: the kinds of device they came from, the latest first.
 * @typedef {{ Count: number, Many: boolean, Until: number, First: string, Last: string, Why: "password" | "code" | "step" | "passkey", Alike: boolean, Known: number, Devices: string[] | null }} Attempts
 */

/** The day and the time of a moment in Vienna; the page turns the day into German by itself. @param {string} moment @returns {[string, string]} */
export const dayAndTime = (moment) => [spokenDay(today(new Date(moment)), "en", true), clockTime(moment).slice(-5)];

/** What was wrong, said of one attempt, of two on one day and of the last of several. @type {Record<Attempts["Why"], ((day: string, time: string, before: string) => string)[]>} */
const wrong = {
  password: [
    (day, time) => "On " + day + " at " + time + " the password was wrong.",
    (day, time, before) => "On " + day + " at " + before + " and " + time + " the password was wrong.",
    (day, time) => "Most recently, on " + day + " at " + time + ", the password was wrong.",
  ],
  code: [
    (day, time) => "On " + day + " at " + time + " the password was right, but the code was wrong.",
    (day, time, before) => "On " + day + " at " + before + " and " + time + " the password was right, but the code was wrong.",
    (day, time) => "Most recently, on " + day + " at " + time + ", the password was right, but the code was wrong.",
  ],
  step: [
    (day, time) => "On " + day + " at " + time + " the password was right, but the second step was missing.",
    (day, time, before) => "On " + day + " at " + before + " and " + time + " the password was right, but the second step was missing.",
    (day, time) => "Most recently, on " + day + " at " + time + ", the password was right, but the second step was missing.",
  ],
  passkey: [
    (day, time) => "On " + day + " at " + time + " a passkey was not accepted.",
    (day, time, before) => "On " + day + " at " + before + " and " + time + " a passkey was not accepted.",
    (day, time) => "Most recently, on " + day + " at " + time + ", a passkey was not accepted.",
  ],
};
/**
 * @param {Attempts} told
 * @returns {{ title: string, text: string[], password: boolean }} password: whether a new password is what helps
 */
export function attemptsNotice({ Count, Many, First, Last, Why, Alike, Known, Devices }) {
  const [day, time] = dayAndTime(Last), [firstDay, before] = dayAndTime(First), two = Count === 2 && Alike && firstDay === day;
  const password = Why !== "passkey" || !Alike, others = Known - (Why === "code" || Why === "step" ? 1 : 0);
  const from = Devices || [], devices = verbatim(from.slice(0, 3).join(", "));
  return {
    title: Many ? "More than 99 sign-in attempts were refused" : Count === 1 ? "One sign-in attempt was refused" : Count + " sign-in attempts were refused",
    text: [
      wrong[Why][Count === 1 || (two && before === time) ? 0 : two ? 1 : 2](day, time, before),
      // What the sentence on the last one leaves out.
      two || others < 1 ? "" : Known === 1 ? "One of them had the right password." : Known + " of them had the right password.",
      // Whoever it was may know the device. A few are named, an old entry has none.
      from.length > 3 ? "Devices: " + devices + " and others" : from.length > 1 ? "Devices: " + devices : from.length ? "Device: " + devices : "",
      Known ? "If that was not you, someone knows your password: change it now." : password ? "If that was not you, change your password." : "If that was not you, check your passkeys.",
    ].filter(Boolean),
    password,
  };
}
