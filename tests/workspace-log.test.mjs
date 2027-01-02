import assert from "node:assert/strict";
import test from "node:test";
import { wordings } from "../ops/i18n-catalogue.mjs";
import { createTranslator, unframed } from "../web/i18n.js";
import { logLine } from "../web/workspace-log.js";

// What a page shows of a line: its text, its line breaks as " / ".
const shown = (line) => unframed(line.split("<br>").map((part) => part.split(/<[^<>]*>/).join("")).join(" / ").replaceAll("\u00a0", " "));
const row = { at: "2027-01-05T18:42:10.123456Z", username: "leitung" };

test("a booking's line names its amount, not its cents", async () => {
  const reversal = { ...row, action: "Storno · Pump · 11880 Cent", reversed: true, label: "Pump", cents: 11880 };
  assert.equal(shown(logLine(reversal)), "05/01/2027, 19:42:10 · leitung · Reversal · Pump · € 118,80");
  assert.equal(shown(logLine({ ...row, action: "Buchung · <b> · 0 Cent", reversed: false, label: "<b>", cents: 0 })), "05/01/2027, 19:42:10 · leitung · Booking · &lt;b&gt; · € 0,00");
  assert.equal(shown(createTranslator(await wordings())(logLine(reversal).slice(3, -4))), "05.01.2027, 19:42:10 · leitung · Storno · Pump · € 118,80");
});

test("any other line says what was done, its times as on every page", () => {
  assert.equal(shown(logLine({ ...row, action: "Anmeldung", device: "d1", local_time: "2027-01-05T18:42:09Z" })),
    "05/01/2027, 19:42:10 · leitung · Anmeldung / Recording device d1 · Device time 05/01/2027, 19:42:09");
  // The register of numbers has no time.
  assert.equal(shown(logLine({ at: "", username: "Hauptgerät", action: "1–999" })), "Hauptgerät · 1–999");
});
