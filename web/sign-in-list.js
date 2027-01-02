// @ts-check
// The last sign-ins of an account, with the attempts that were refused (server/sign_ins.go), on top of its own page.
import { attemptsNotice, clockTime, dayAndTime, esc, icon, laterDay, own, today } from "./shared.js";

/**
 * The sign-ins of one day with the same device, or the attempts that had the same thing wrong as well. Refused: what that was. Current: one of
 * them opened this session.
 * @typedef {{ First: string, Last: string, Times: number, Browser: string, Refused: "" | keyof typeof wrong, Current: boolean }} SignIns
 */
const wrong = { password: "Wrong password", code: "Right password, wrong code", step: "Right password, no second step", passkey: "Passkey not accepted" };
const shown = 4;

/** @param {SignIns[]} signIns the latest first @param {string} [now] today */
export function signInRows(signIns, now = today()) {
  const named = { [now]: "Today", [laterDay(now, -1)]: "Yesterday" };
  return signIns.map(({ First, Last, Times, Browser, Refused, Current }) => {
    const [day, until] = dayAndTime(Last), from = clockTime(First).slice(-5), many = Times > 1;
    return {
      day: named[today(new Date(Last))] || day, time: from === until ? until : from + " to " + until, device: Browser, current: Current,
      said: Refused ? wrong[Refused] : many ? Times + " sign-ins" : "", refused: Refused && (many ? Times + "× refused" : "Refused"),
    };
  });
}
/** @param {ReturnType<typeof signInRows>[number]} row */
const line = ({ day, time, device, said, current, refused }) =>
  "<li><div><strong><span>" + day + "</span>, <span>" + time + "</span></strong><small>" + (device ? own(device) : "Device not recorded") + "</small>" +
  (said ? "<small>" + said + "</small>" : "") + "</div>" +
  (refused ? '<span class="sign-in-refused">' + refused + "</span>"
    : '<span class="sign-in-opened">' + icon("Check") + (current ? "<span>Now</span>" : '<span class="visually-hidden">Signed in</span>') + "</span>") + "</li>";
/**
 * @param {{ signIns: SignIns[], attempts: import("./sign-in-attempts.js").Attempts | null }} account
 * @param {(password: boolean) => string} buttons what the person can do about the attempts they are told of
 * @param {string} [now] today
 */
export function signInCard({ signIns, attempts }, buttons, now = today()) {
  const rows = signInRows(signIns, now).map(line), told = attempts && attemptsNotice(attempts);
  return '<section class="panel sign-ins"><h2>Last sign-ins</h2>' +
    (told ? '<div class="sign-in-told"><strong>' + esc(told.title) + "</strong>" + told.text.map((text) => "<p>" + esc(text) + "</p>").join("") + '<div class="actions">' + buttons(told.password) + "</div></div>" : "") +
    "<ul>" + rows.slice(0, shown).join("") + "</ul>" +
    (rows.length > shown ? "<details><summary>Earlier sign-ins</summary><ul>" + rows.slice(shown).join("") + "</ul></details>" : "") +
    "<p class='sign-in-note'><span>Only you see the devices.</span> <span>Entries are kept for 90 days.</span></p></section>";
}
