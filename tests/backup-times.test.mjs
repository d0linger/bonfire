import assert from "node:assert/strict";
import test from "node:test";
import { cronGiven, cronOf, timesOf, timesText, weekdayOf } from "../web/backup-times.js";
import { createTranslator } from "../web/i18n.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

const read = (markup) => markup.split(/<[^<>]*>/).join("");
const all = [1, 2, 3, 4, 5, 6, 0];

test("an expression of days and a time is read as such, and written as it was", () => {
  for (const [cron, days, time] of [
    ["0 2 * * *", all, "02:00"], ["30 2 * * 1,4", [1, 4], "02:30"], ["5 23 * * 0", [0], "23:05"], ["0 0 * * 1,2,3,4,5", [1, 2, 3, 4, 5], "00:00"],
  ]) {
    assert.deepEqual(timesOf(cron), { days, time }, cron);
    assert.equal(cronOf({ days, time }), cron);
  }
  // Written otherwise it says the same.
  for (const [cron, same] of [["00 02 * * 0-6", "0 2 * * *"], [" 30  2 ? * 4,1,1 ", "30 2 * * 1,4"], ["0 7 * * 1-5", "0 7 * * 1,2,3,4,5"], ["0 7 * * 5-6,0", "0 7 * * 0,5,6"]])
    assert.equal(cronOf(timesOf(cron)), same);
});

test("whatever days and a time cannot say stays an expression", () => {
  for (const cron of ["", "@daily", "@every 12h", "*/30 * * * *", "0 2,14 * * *", "0 */6 * * *", "0 2 1 * *", "0 2 * 1 *", "0 2 * * 7", "0 2 * * 5-1", "0 2 * * MON-FRI", "0 2 * * 1,", "0 2 * * 1#2", "60 2 * * *", "0 24 * * *", "0 2 * *", "0 2 * * * *", "TZ=UTC 0 2 * * *"])
    assert.equal(timesOf(cron), null, cron);
  assert.equal(timesText("0 2 1 * *"), "0 2 1 * *");
  assert.equal(timesText("<b>"), "&lt;b&gt;");
});

test("the form sends what was chosen", () => {
  const form = (fields) => { const data = new FormData(); for (const [name, value] of fields) data.append(name, value); return cronGiven(data); };
  assert.equal(form([["when", "times"], ["day", "1"], ["day", "4"], ["day", "0"], ["time", "02:30"]]), "30 2 * * 0,1,4");
  assert.equal(form([["when", "times"], ...all.map((day) => ["day", String(day)]), ["time", "09:05"]]), "5 9 * * *");
  assert.equal(form([["when", "formula"], ["cron", " 0 */6 * * * "]]), "0 */6 * * *");
  for (const when of ["bookings", "hand"]) assert.equal(form([["when", when]]), "");
});

test("a schedule is told in words, in German as well", async () => {
  const german = createTranslator(await wordings()), told = (cron) => [...timesText(cron).matchAll(/<span>(.*?)<\/span>/g)].map(([, text]) => german(text)).join(" ");
  assert.equal(read(timesText("0 3 * * *")), "Every day at 03:00");
  assert.equal(read(timesText("30 2 * * 4,1")), "Mo, Th at 02:30");
  assert.deepEqual([told("0 3 * * *"), told("30 2 * * 0,1,2,3,4,5")], ["Jeden Tag um 03:00", "Mo Di Mi Do Fr So um 02:30"]);
  assert.deepEqual(["2027-01-11", "2027-01-10"].map(weekdayOf).map(german), ["Montag", "Sonntag"]);
});
