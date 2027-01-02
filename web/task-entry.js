// @ts-check
// The form for what is to be done by a day, and the file that puts it into a calendar (own-tasks.js). Loaded when it is needed.
import { dat, esc, interfaceLanguage, laterDay, shownFrom, today, translatedIn, verbatim } from "./shared.js";

/**
 * @typedef {import("./own-tasks.js").Task} Task
 * @typedef {{
 *   change: (body: object) => Promise<void>, action: (run: () => unknown) => Promise<void>, dialog: HTMLDialogElement, show: (title: string, content: string) => void,
 *   saved: (said: string) => void, again: (said: string) => Promise<void>, confirm: (title: string, body: string, act: string) => Promise<boolean>,
 * }} Page saved: shows the list as it is now and says something. again: reads everything anew and then says something
 */

/** @param {Page} page @param {Task} [task] the one to change */
export function editTask(page, task) {
  page.show(task ? "Change task" : "New task", '<form id="own-task"><div class="form"><label class="form-wide"><span class="required-label">What is to be done?</span>' +
    '<input name="Task" required minlength="3" maxlength="200" autocomplete="off" value="' + esc(task?.Task || "") + '"></label>' +
    '<label><span class="required-label">By when?</span><input name="Due" type="date" required min="2000-01-01" max="2099-12-31" value="' + esc(task?.Due || "") + '"></label>' +
    '<label class="task-yearly"><input name="Yearly" type="checkbox"' + (task?.Yearly ? " checked" : "") + "> Every year</label></div>" +
    '<div class="actions"><button>Save</button>' + (task ? '<button type="button" class="secondary" data-task-gone>Delete</button>' : "") + '<button type="button" class="secondary" data-act="cancel">Cancel</button></div></form>');
  const form = /** @type {HTMLFormElement} */ (page.dialog.querySelector("#own-task")), input = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
  // Sent again after an answer that got lost, it is the same task.
  const ID = task?.ID || crypto.randomUUID(), Revision = task?.Revision || 0;
  const send = async (/** @type {object} */ body, /** @type {() => string} */ said) => {
    try {
      await page.change({ ID, Revision, ...body });
    } catch (/** @type {any} */ error) {
      // Somebody else has changed it, or another year runs by now.
      if (task && error.status === 409) return page.again(error.message);
      throw error;
    }
    page.saved(said());
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const Due = input("Due").value;
    page.action(() => send({ Task: input("Task").value.trim(), Due, Yearly: input("Yearly").checked }, () => (shownFrom(Due) > today() ? "Saved. It shows here from " + dat(shownFrom(Due)) + "." : "Saved.")));
  });
  form.querySelector("[data-task-gone]")?.addEventListener("click", () => page.action(async () => {
    if (task && await page.confirm("Delete the task?", "<p>" + esc(verbatim(task.Task)) + "</p>", "Delete")) await send({ Step: "gone" }, () => "Deleted.");
  }));
}

const plain = (/** @type {string} */ text) => text.replace(/\p{Cc}+/gu, " ").replace(/[\\;,]/g, "\\$&");
// A line holds 75 bytes at most; what is longer goes on in the next, behind a blank.
function folded(/** @type {string} */ line) {
  const size = new TextEncoder(), parts = [""];
  let room = 75;
  for (const sign of line) {
    const bytes = size.encode(sign).length;
    if (bytes > room) {
      parts.push(" ");
      room = 74;
    }
    parts[parts.length - 1] += sign;
    room -= bytes;
  }
  return parts.join("\r\n");
}
const stamp = (/** @type {string} */ day) => day.replaceAll("-", "");

/**
 * The file a calendar takes over: each task a whole day that does not count as busy, with a reminder a week and a day before,
 * both at nine. Taken over again, a task replaces its earlier self. It names no METHOD: this is no invitation.
 * @param {Task[]} tasks @param {Date} now
 */
export function calendarFile(tasks, now) {
  const wording = (/** @type {string} */ text) => plain(translatedIn(interfaceLanguage(), text)), made = now.toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z";
  const remind = (/** @type {string} */ before, /** @type {string} */ what) => ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + what, "TRIGGER:-" + before, "END:VALARM"];
  const event = ({ ID, Task, Due, Yearly, Revision }) => {
    const what = plain(Task);
    // The last day of February in a year without a 29th.
    return ["BEGIN:VEVENT", "UID:" + ID + "@bonfire", "DTSTAMP:" + made, "SEQUENCE:" + Revision, "DTSTART;VALUE=DATE:" + stamp(Due), "DTEND;VALUE=DATE:" + stamp(laterDay(Due, 1)),
      ...(Yearly ? ["RRULE:FREQ=YEARLY" + (Due.endsWith("-02-29") ? ";BYMONTH=2;BYMONTHDAY=-1" : "")] : []), "SUMMARY:" + what, "DESCRIPTION:" + wording("From BONFIRE. Tick it off there once it is done."), "TRANSP:TRANSPARENT",
      ...remind("P6DT15H", what), ...remind("PT15H", what), "END:VEVENT"];
  };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BONFIRE//To do//EN", "CALSCALE:GREGORIAN", ...tasks.flatMap(event), "END:VCALENDAR", ""].map(folded).join("\r\n");
}
