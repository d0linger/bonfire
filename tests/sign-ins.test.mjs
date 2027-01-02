// What a person reads about the sign-ins to their account: the list with the attempts in it, and the notice of refused ones,
// in both languages. All of it is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { createTranslator, sourceText, unframed } from "../web/i18n.js";
import { attemptsNotice, dayAndTime } from "../web/sign-in-attempts.js";
import { signInCard, signInRows } from "../web/sign-in-list.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

const german = createTranslator(await wordings());
const told = (more) => ({ Count: 1, Many: false, Until: 7, First: "2040-01-07T21:41:10Z", Last: "2040-01-07T21:41:10Z", Why: "password", Alike: true, Known: 0, ...more });
const both = (attempts) => {
  const { title, text } = attemptsNotice(attempts);
  return [title, ...text].map((line) => [line, german(line)]);
};

test("a moment is told by its day and time in Vienna", () => {
  assert.deepEqual(dayAndTime("2040-01-07T22:59:59Z"), ["7 January 2040", "23:59"]);
  assert.deepEqual(dayAndTime("2040-01-07T23:00:00Z"), ["8 January 2040", "00:00"]);
  assert.deepEqual(dayAndTime("2040-07-31T22:05:00Z"), ["1 August 2040", "00:05"]);
});

test("one refused attempt, two on a day, and the last of several", () => {
  assert.deepEqual(both(told({})), [
    ["One sign-in attempt was refused", "Ein Anmeldeversuch wurde abgewiesen"],
    ["On 7 January 2040 at 22:41 the password was wrong.", "Am 7. Jänner 2040 um 22:41 war das Passwort falsch."],
    ["If that was not you, change your password.", "Waren Sie das nicht, ändern Sie Ihr Passwort."],
  ]);
  const two = told({ Count: 2, Last: "2040-01-07T21:42:10Z" });
  assert.deepEqual(both(two).slice(0, 2), [
    ["2 sign-in attempts were refused", "2 Anmeldeversuche wurden abgewiesen"],
    ["On 7 January 2040 at 22:41 and 22:42 the password was wrong.", "Am 7. Jänner 2040 um 22:41 und 22:42 war das Passwort falsch."],
  ]);
  // In one minute, on two days, and with different things wrong.
  assert.equal(attemptsNotice({ ...two, Last: two.First }).text[0], "On 7 January 2040 at 22:41 the password was wrong.");
  for (const more of [{ First: "2040-01-06T21:41:10Z" }, { Alike: false }, { Count: 3 }])
    assert.deepEqual(both({ ...two, ...more })[1], ["Most recently, on 7 January 2040 at 22:42, the password was wrong.", "Zuletzt war am 7. Jänner 2040 um 22:42 das Passwort falsch."]);
  assert.deepEqual(both(told({ Count: 100, Many: true }))[0], ["More than 99 sign-in attempts were refused", "Mehr als 99 Anmeldeversuche wurden abgewiesen"]);
});

test("who has the password already is told so, once", () => {
  const known = (more) => both(told(more)).slice(1).map(([, line]) => line);
  const now = "Waren Sie das nicht, kennt jemand Ihr Passwort: Ändern Sie es jetzt.";
  assert.deepEqual(known({ Why: "code", Known: 1 }), ["Am 7. Jänner 2040 um 22:41 war das Passwort richtig, der Code aber falsch.", now]);
  assert.deepEqual(known({ Why: "step", Known: 2, Count: 2, First: "2040-01-07T21:40:10Z" }), ["Am 7. Jänner 2040 um 22:40 und 22:41 war das Passwort richtig, es fehlte aber der zweite Schritt.", now]);
  // The last one's sentence says it of that one alone.
  assert.deepEqual(known({ Why: "code", Known: 1, Count: 5, Alike: false }), ["Zuletzt war am 7. Jänner 2040 um 22:41 das Passwort richtig, der Code aber falsch.", now]);
  assert.deepEqual(known({ Why: "code", Known: 4, Count: 5, Alike: false })[1], "Bei 4 davon stimmte das Passwort.");
  assert.deepEqual(known({ Known: 1, Count: 5, Alike: false }).slice(1), ["Bei einem davon stimmte das Passwort.", now]);
});

test("the notice names the devices, as far as they are known", () => {
  const from = (...Devices) => both(told({ Devices })).slice(2, -1).flat().map(unframed);
  assert.deepEqual(from("Firefox · Windows"), ["Device: Firefox · Windows", "Gerät: Firefox · Windows"]);
  assert.deepEqual(from("Firefox · Windows", "Safari · iOS"), ["Devices: Firefox · Windows, Safari · iOS", "Geräte: Firefox · Windows, Safari · iOS"]);
  assert.deepEqual(from("A", "B", "C", "D"), ["Devices: A, B, C and others", "Geräte: A, B, C und andere"]);
  assert.deepEqual([from(), both(told({ Devices: null })).length], [[], 3]);
  // The name is data: a word of the page in it stays as it is.
  assert.equal(from("Yesterday")[1], "Gerät: Yesterday");
});

test("a new password helps against all but a refused passkey", () => {
  const passkey = told({ Why: "passkey" });
  assert.deepEqual(both(passkey).slice(1), [
    ["On 7 January 2040 at 22:41 a passkey was not accepted.", "Am 7. Jänner 2040 um 22:41 wurde ein Passkey nicht angenommen."],
    ["If that was not you, check your passkeys.", "Waren Sie das nicht, prüfen Sie Ihre Passkeys."],
  ]);
  assert.deepEqual([attemptsNotice(passkey).password, attemptsNotice({ ...passkey, Count: 2, Alike: false }).password, attemptsNotice(told({})).password], [false, true, true]);
});

test("sign-ins and attempts are one list, the latest first", () => {
  const day = (First, Last, Times, Browser, Refused = "", Current = false) => ({ First, Last, Times, Browser, Refused, Current });
  const signIns = [
    day("2040-01-08T07:10:00Z", "2040-01-08T09:00:30Z", 3, "Chrome · Windows", "", true),
    day("2040-01-07T21:41:10Z", "2040-01-07T21:42:10Z", 3, "Firefox · Windows", "password"),
    day("2040-01-07T20:00:10Z", "2040-01-07T20:00:50Z", 2, "Firefox · Windows", "code"),
    day("2040-01-05T17:20:00Z", "2040-01-05T17:20:00Z", 1, "Safari · iOS"),
    day("2039-12-20T08:00:00Z", "2039-12-20T08:00:00Z", 1, ""),
  ];
  assert.deepEqual(signInRows(signIns, "2040-01-08").map(({ day, time, device, said, current, refused }) => [day, time, device, said, current, refused]), [
    ["Today", "08:10 to 10:00", "Chrome · Windows", "3 sign-ins", true, ""],
    ["Yesterday", "22:41 to 22:42", "Firefox · Windows", "Wrong password", false, "3× refused"],
    ["Yesterday", "21:00", "Firefox · Windows", "Right password, wrong code", false, "2× refused"],
    ["5 January 2040", "18:20", "Safari · iOS", "", false, ""],
    ["20 December 2039", "09:00", "", "", false, ""],
  ]);
  const card = (attempts) => signInCard({ signIns, attempts }, (password) => (password ? "<button>Change password</button>" : "") + "<button>That was me</button>", "2040-01-08");
  const words = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => german(sourceText({ nodeType: 3, data: part })).trim()).filter(Boolean);
  const quiet = card(null), loud = card(told({ Count: 5, Alike: false, Known: 2 }));
  assert.deepEqual(words(quiet), [
    "Letzte Anmeldungen",
    "Heute", ",", "08:10 bis 10:00", "Chrome · Windows", "3 Anmeldungen", "Jetzt",
    "Gestern", ",", "22:41 bis 22:42", "Firefox · Windows", "Falsches Passwort", "3× abgewiesen",
    "Gestern", ",", "21:00", "Firefox · Windows", "Richtiges Passwort, falscher Code", "2× abgewiesen",
    "5. Jänner 2040", ",", "18:20", "Safari · iOS", "Anmeldung erfolgreich",
    "Frühere Anmeldungen",
    "20. Dezember 2039", ",", "09:00", "Gerät nicht erfasst", "Anmeldung erfolgreich",
    "Die Geräte sehen nur Sie.", "Einträge bleiben 90 Tage.",
  ]);
  assert.equal(quiet.includes("<button"), false);
  assert.ok(loud.includes("<button>Change password</button><button>That was me</button>"));
  // A browser's name is data, whatever it holds.
  assert.ok(signInCard({ signIns: [{ ...signIns[0], Browser: "<b>Now</b>" }], attempts: null }, () => "").includes('<span translate="no">&lt;b&gt;Now&lt;/b&gt;</span>'));
});
