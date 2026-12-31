// Donation data for the tax office, end to end through the API: the general
// cashbook's review holds the donations of every workspace, identifiers from
// the register lookup are read onto contacts and kept on later edits, and the
// file for FinanzOnline sends new donors first (E), changed totals as changes
// (A) and donors gone as cancellations (S), each under its yearly reference.
// Every name, date and amount here is invented.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { today } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { disposableProject, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

// Transmissions are read from the stack's database: the Compose project is
// checked against BONFIRE_URL before anything is signed in or made.
const project = disposableProject();
const call = await onlineClient();
// A year no other suite holds, so its fiscal year never overlaps theirs.
const [far] = await unusedYears(call, 4000, 9000, 1), day = far + "-05-04";
const fiscal = await call("years", { Name: "Tax office exercise " + far, Starts: day, Ends: day });
const ledger = (await call("events?year=" + fiscal.ID)).find((e) => e.General);
const event = await call("events", { Year: fiscal.ID, Name: "Tax office fair " + far, Starts: day, Ends: day });
// A past year, as the tax office takes, that no earlier run transmitted: a
// run stopped after its transmission would make the next file a correction.
// Only the database knows every cashbook's transmissions.
const transmitted = execFileSync("docker", ["compose", "-p", project, "exec", "-T", "db", "psql", "-X", "-At", "-U", "bonfire", "-d", "bonfire",
  "-c", "SELECT DISTINCT r.period FROM donation_report_steps s JOIN donation_reports r ON r.id=s.report WHERE s.status='Übermittelt'"], { encoding: "utf8" }).split(/\s+/).filter(Boolean);
const open = [], thisYear = Number(today().slice(0, 4));
// Last year stays open: its transmission would end what donor-check.mjs looks at.
for (let y = 2017; y < thisYear - 1; y++) if (!transmitted.includes(String(y))) open.push(String(y));
assert.ok(open.length >= 2, "Every past reporting year holds a transmission already: run this suite on a fresh database.");
const period = open.splice(randomInt(open.length), 1)[0];
// A second year, which goes through the federation's sheet.
const federal = open[randomInt(open.length)];
const donor = { "X-Bonfire-Event": ledger.ID, "X-Bonfire-Donor": "true" };
const ordinary = { "X-Bonfire-Event": ledger.ID };
const command = (Action, data = {}, status = 200, headers = donor) => call("donation-reports", { Action, Period: period, ...data }, status, headers);
const op = (Kind, Target, Data, Base = 0) => ({ ID: randomUUID(), Seq: 1, Kind, Target, Base, Data: { Date: day, ...Data } });
const send = (where, ...Ops) => call("online?event=" + where, { Ops }, 200, { ...donor, "X-Bonfire-Event": where });
const tag = randomUUID().slice(0, 6);
const person = (given, birth) => ({ Label: given + " Invented " + tag, Fields: { given, family: "Invented " + tag, birth, zip: "4020", town: "Linz" } });
const [anna, bert, cara, dora] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
await send(ledger.ID, op("contact", anna, person("Anna", "1970-01-02")), op("contact", bert, person("Bert", "1980-03-04")),
  op("contact", cara, person("Cara", "1990-05-06")), op("contact", dora, person("Dora", "1960-07-08")));
const gift = (Contact, Amount) => ({ target: randomUUID(), Contact, Amount });
const gifts = [gift(anna, 5000), gift(anna, 5000), gift(bert, 3000), gift(cara, 1234), gift(dora, 700)];
const donation = (g, extra = {}) => op("donation", g.target, { Label: "Gift " + tag, Amount: g.Amount, Contact: g.Contact, Method: "Bar", Fields: { reporting: period }, ...extra });
await send(ledger.ID, ...gifts.slice(0, 3).map((g) => donation(g)), donation(gifts[4]));
// A donation in an event counts in the general cashbook's review too.
await send(event.ID, donation(gifts[3]));
const mine = (preview) => preview.daten.Spenden.filter((l) => [anna, bert, cara, dora].includes(l.Kontakt));
let preview = await command("Vorschau");
assert.equal(preview.daten.Format, "BONFIRE-Spendenpruefung/2");
assert.equal(mine(preview).length, 5);
assert.ok(mine(preview).some((l) => l.Kontakt === cara && l.Arbeitsbereich === event.Name));
assert.ok(mine(preview).every((l) => l.Person.PLZ === "4020" && l.Person.Ort === "Linz" && !l.Person.VBPK));

// Identifiers from the register lookup; only an account with donor access reads them in.
const key = () => randomBytes(128).toString("base64");
const keys = { [anna]: key(), [bert]: key(), [dora]: key(), [cara]: key() };
const born = { [anna]: "1970-01-02", [bert]: "1980-03-04", [cara]: "1990-05-06", [dora]: "1960-07-08" };
const given = { [anna]: "Anna", [bert]: "Bert", [cara]: "Cara", [dora]: "Dora" };
const line = (c, Geburtsdatum = born[c], Vorname = given[c]) => ({ Kontakt: c, VBPK: keys[c], Geburtsdatum, Vorname, Nachname: "Invented " + tag });
await command("vbPK", { Keys: [line(anna)] }, 403, ordinary);
await command("vbPK", { Keys: [{ ...line(anna), VBPK: "too short" }] }, 422);
// A line break inserted into a valid identifier, every character kept: refused
// for the break itself, not for a length that removing it would repair.
await command("vbPK", { Keys: [{ ...line(anna), VBPK: keys[anna].slice(0, 84) + "\n" + keys[anna].slice(84) }] }, 422);
// A result for a date of birth the contact no longer has stores nothing.
assert.deepEqual(await command("vbPK", { Keys: [line(anna, "1970-01-03")] }), { stored: 0, changed: 1 });
// So does one for a name the contact no longer has; spaces do not count.
assert.deepEqual(await command("vbPK", { Keys: [line(anna, born[anna], "Annette")] }), { stored: 0, changed: 1 });
assert.equal((await command("vbPK", { Keys: [anna, bert, dora].map((c) => line(c, born[c], " " + given[c] + "  ")) })).stored, 3);
// A contact change neither sets an identifier nor loses it; without donor access it is not shown.
// Reading the identifiers in gave the contacts a new revision.
// A change that sends another identifier, as a copy of the fields would, keeps the stored one.
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Note: "Invented correction", Fields: { ...person("Anna", "1970-01-02").Fields, vbpk: key() } }, 2));
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Label: "Anna Renamed " + tag, Note: "Invented correction" }, 3));
const shown = (await call("online?event=" + ledger.ID, {}, 200, ordinary)).entries.find((r) => r.ID === anna);
assert.equal(shown.Data.Label, "Anna Renamed " + tag);
assert.equal(shown.Data.Fields.vbpk, undefined);
assert.equal(shown.Data.Fields.birth, undefined);
preview = await command("Vorschau");
assert.equal(mine(preview).find((l) => l.Kontakt === anna).Person.VBPK, keys[anna]);
// A corrected date of birth names another person: the identifier needs a new lookup.
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-03"), Note: "Invented correction" }, 4));
assert.equal(mine(await command("Vorschau")).find((l) => l.Kontakt === anna).Person.VBPK ?? "", "");
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Note: "Invented correction" }, 5));
assert.equal((await command("vbPK", { Keys: [line(anna)] })).stored, 1);
// A name written differently, as the register compares it, is the same person.
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Note: "Invented correction", Fields: { ...person("Anna", "1970-01-02").Fields, given: "ANNA" } }, 7));
assert.equal(mine(await command("Vorschau")).find((l) => l.Kontakt === anna).Person.VBPK, keys[anna]);
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Note: "Invented correction" }, 8));

const records = (xml) =>
  [...xml.matchAll(/<Sonderausgaben Uebermittlungs_Typ="([EAS])">\s*<RefNr>([^<]+)<\/RefNr>(?:\s*<Betrag>([^<]+)<\/Betrag>)?(?:\s*<vbPK>([^<]+)<\/vbPK>)?/g)]
    .map(([, type, ref, amount, vbpk]) => ({ type, ref, amount, vbpk }));
const review = async () => {
  const report = randomUUID(), now = await command("Vorschau");
  const step = (Action, extra = {}, status = 200) => command(Action, { Report: report, Request: randomUUID(), Reason: "Invented review note", Digest: now.sha256, ...extra }, status);
  await step("Geprüft");
  await command("FinanzOnline", { Report: report }, 422);
  await step("Exportiert");
  return { report, step };
};
let run = await review();
// The run holds the event's donation too: it can no longer be removed there.
assert.match(await call("events/entries", { Event: event.ID, Target: gifts[3].target, Revision: 1, Action: "remove", Destination: "",
  Reason: "Invented removal", Request: randomUUID() }, 409), /donation review already exists/);
await call("donation-reports", { Action: "FinanzOnline", Period: String(thisYear), Report: run.report }, 422, donor);
const first = await command("FinanzOnline", { Report: run.report });
assert.match(first.datei, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<SonderausgabenUebermittlung xmlns="https:\/\/finanzonline.bmf.gv.at\/fon\/ws\/uebermittlungSonderausgaben">/);
assert.match(first.datei, new RegExp("<Uebermittlungsart>FF</Uebermittlungsart>\\s*<Zeitraum>" + period + "</Zeitraum>"));
assert.ok(first.OhneKennzeichen >= 1);
const byKey = (list, contact) => list.find((r) => r.vbpk === keys[contact]);
const sent = records(first.datei);
assert.deepEqual([byKey(sent, anna)?.amount, byKey(sent, bert)?.amount, byKey(sent, dora)?.amount], ["100.00", "30.00", "7.00"]);
assert.ok([anna, bert, dora].every((c) => byKey(sent, c).type === "E" && byKey(sent, c).ref.startsWith(period + "-")));
const refs = Object.fromEntries([anna, bert, dora].map((c) => [c, byKey(sent, c).ref]));
// Built again before it was sent, the file is the same with a new MessageRefId.
const again = await command("FinanzOnline", { Report: run.report });
assert.notEqual(again.MessageRefId, first.MessageRefId);
assert.equal(byKey(records(again.datei), bert).ref, refs[bert]);
// The transmission names the file uploaded, one built for this run.
await run.step("Übermittelt", { MessageRef: "0".repeat(32) }, 422);
await run.step("Übermittelt", { MessageRef: again.MessageRefId });
// FinanzOnline's protocol names the file uploaded; its rejections are sent again.
const protocol = (ref, info, refs = [], mode = "P", code = "1") =>
  '<?xml version="1.0" encoding="UTF-8"?><SonderausgabenResponse xmlns="https://finanzonline.bmf.gv.at/fon/ws/uebermittlungSonderausgaben">' +
  "<MessageSpec><MessageRefId>" + ref + "</MessageRefId><EinbringungsTimestamp>2026-02-01T10:00:00</EinbringungsTimestamp><Art>UEB_SA</Art>" +
  "<Uebermittlung>" + mode + "</Uebermittlung><Info>" + info + "</Info></MessageSpec>" +
  refs.map((r) => "<SonderausgabenError><RefNr>" + r + "</RefNr><Error><Code>" + code + "</Code><Text>Invented</Text></Error></SonderausgabenError>").join("") +
  "</SonderausgabenResponse>";
// The first file was uploaded, not the one named: its protocol is refused
// until the transmission names it, which it can while no protocol of the
// run has been read.
assert.match(await command("Protokoll", { File: protocol(first.MessageRefId, "OK") }, 422), /with this file/);
await run.step("Übermittelt", { MessageRef: first.MessageRefId });
// The run is confirmed or corrected once the protocol of the file uploaded
// has been read: until then its transmission can still name another file.
assert.match(await run.step("Korrektur", {}, 422), /protocol/);
await command("Protokoll", { File: "<not-a-protocol/>" }, 422);
await command("Protokoll", { File: protocol("0".repeat(32), "OK") }, 422);
await command("Protokoll", { File: protocol(first.MessageRefId, "OK", [], "T") }, 422);
await command("Protokoll", { File: protocol(first.MessageRefId, "TWOK", [period + "-99999"]) }, 422);
// The first file was uploaded, not the one built again: its protocol counts.
// Partly accepted names what was rejected.
assert.match(await command("Protokoll", { File: protocol(first.MessageRefId, "TWOK", []) }, 422), /names none/);
assert.match(await command("Protokoll", { File: protocol(first.MessageRefId, "OK", [refs[anna]]) }, 422), /names rejected/);
// Only FinanzOnline's answer is read, not another document with its fields.
await command("Protokoll", { File: protocol(first.MessageRefId, "OK").replaceAll("SonderausgabenResponse", "Invented") }, 422);
// A protocol is read in the workspace whose run built the file.
assert.match(await command("Protokoll", { File: protocol(first.MessageRefId, "TWOK", [refs[anna]]) }, 422, { ...donor, "X-Bonfire-Event": event.ID }), /No file built here/);
// A donor FinanzOnline holds under another reference is rejected like the
// others, and counted apart, by any of the errors named for it.
const twoErrors = protocol(first.MessageRefId, "TWOK", [refs[anna], refs[anna]]).replace(/<Code>1<\/Code>(?![\s\S]*<Code>)/, "<Code>ERR-U-008</Code>");
assert.match(twoErrors, /<Code>1<\/Code>[\s\S]*<Code>ERR-U-008<\/Code>/);
assert.deepEqual(await command("Protokoll", { File: twoErrors }), { Info: "TWOK", Abgewiesen: 1, AndereReferenz: 1 });
await command("Protokoll", { File: protocol(first.MessageRefId, "OK") }, 422);
// The other file of that run was not transmitted: its protocol is refused.
await command("Protokoll", { File: protocol(again.MessageRefId, "NOK") }, 422);
await run.step("Korrektur");

// After the transmission: Bert's total changes, Dora's gift moves to another
// year, Cara gets her identifier. Anna's total is unchanged, but the protocol
// rejected her record, so the next file sends it again as a first one.
await send(ledger.ID, { ...donation({ ...gifts[2], Amount: 4000 }, { Note: "Invented correction" }), Base: 1 },
  { ...donation(gifts[4], { Note: "Invented correction", Fields: { reporting: String(Number(period) - 1) } }), Base: 1 });
await command("vbPK", { Keys: [line(cara)] });
run = await review();
const second = records((await command("FinanzOnline", { Report: run.report })).datei);
const ofRef = (contact) => second.find((r) => r.ref === refs[contact]);
assert.deepEqual(ofRef(anna), { type: "E", ref: refs[anna], amount: "100.00", vbpk: keys[anna] });
assert.deepEqual(ofRef(bert), { type: "A", ref: refs[bert], amount: "40.00", vbpk: undefined });
assert.deepEqual(ofRef(dora), { type: "S", ref: refs[dora], amount: undefined, vbpk: undefined });
assert.equal(byKey(second, cara)?.type, "E");
assert.equal(byKey(second, cara)?.amount, "12.34");
// A merge gives the contact kept the identifier the tax office knows. The
// bookings it could not move are those the browser saw, unchanged.
const merge = async (from, to, status = 200) => {
  const seen = (await call("contacts/usage?contact=" + from)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
  return call("contacts/merge", { From: from, To: to, Reason: "Invented merge", Seen: seen }, status, {});
};
const twin = randomUUID(), fourth = randomUUID(), otherDora = randomUUID();
await send(ledger.ID, op("contact", twin, { ...person("Dora", "1960-07-08"), Fields: { ...person("Dora", "1960-07-08").Fields, distinct: "Entered twice" } }));
await send(ledger.ID, op("contact", fourth, { ...person("Cara", "1990-05-06"), Fields: { ...person("Cara", "1990-05-06").Fields, distinct: "Looked up again" } }));
assert.equal((await command("vbPK", { Keys: [{ Kontakt: fourth, VBPK: key(), Geburtsdatum: "1990-05-06", Vorname: "Cara", Nachname: "Invented " + tag }] })).stored, 1);
// A merge may not move donations to a contact without the donor's details;
// the server tells, as the browser may not see dates of birth.
const bare = randomUUID();
await send(ledger.ID, op("contact", bare, { Label: "Bare " + tag }));
assert.equal((await call("contacts/usage?contact=" + anna + "&keep=" + bare)).keepLacksDonorDetails, true);
assert.equal((await call("contacts/usage?contact=" + anna + "&keep=" + twin)).keepLacksDonorDetails, false);
// Born after the donations, the contact kept would leave them out as well.
// They are booked in the test's own far-off fiscal year.
const late = randomUUID();
const lateBirth = "9999-12-31";
await send(ledger.ID, op("contact", late, { ...person("Anna", lateBirth), Fields: { ...person("Anna", lateBirth).Fields, distinct: "Born later" } }));
assert.equal((await call("contacts/usage?contact=" + anna + "&keep=" + late)).keepLacksDonorDetails, true);
// The merge's end checks the donations it moved: from a duplicate holding
// the donor's details to a contact without them is refused, between two
// contacts without them nothing was reportable and the merge ends.
const moveAndMerge = async (from, to, status, meanwhile = async () => {}) => {
  const gift = randomUUID();
  await send(ledger.ID, op("donation", gift, { Label: "Moved gift " + tag, Amount: 800, Contact: from, Method: "Bar" }));
  const seen = (await call("contacts/usage?contact=" + from)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
  assert.deepEqual(await call("contacts/merge", { From: from, To: to, Reason: "Invented merge", Seen: seen, Begin: true }, 200, {}), { begun: true });
  await send(ledger.ID, { ...op("donation", gift, { Label: "Moved gift " + tag, Amount: 800, Contact: to, Method: "Bar", Note: "Invented merge" }), Base: 1 });
  await meanwhile();
  return call("contacts/merge", { From: from, To: to, Reason: "Invented merge", Seen: [] }, status, {});
};
const gina = randomUUID(), bareTwin = randomUUID(), bareOther = randomUUID();
await send(ledger.ID, op("contact", gina, person("Gina", "1971-02-03")), op("contact", bareTwin, { Label: "Bare twin " + tag }), op("contact", bareOther, { Label: "Bare other " + tag }));
// Also when the duplicate's details are cleared during the merge.
const clearGina = async () => {
  await send(ledger.ID, { ...op("contact", gina, { Label: "Gina " + tag, Note: "Invented edit", Fields: { given: "Gina" } }), Base: 1 });
  assert.equal((await call("contacts/usage?contact=" + anna + "&keep=" + gina)).keepLacksDonorDetails, true);
};
assert.match(await moveAndMerge(gina, bare, 409, clearGina), /donor details/);
await moveAndMerge(bareTwin, bareOther, 200);
// A duplicate without them at the start, given them during the merge, held
// a reportable donation by its end: moved to a contact without them, the
// end is refused as well.
const completed = randomUUID();
await send(ledger.ID, op("contact", completed, { Label: "Completed " + tag }));
assert.match(await moveAndMerge(completed, bare, 409, () =>
  send(ledger.ID, { ...op("contact", completed, { ...person("Jola", "1972-03-04"), Note: "Invented edit" }), Base: 1 })), /donor details/);
// A donation dated before both contacts' births was not reportable before
// the move, so it does not stop the merge's end either.
const [early, earlyKept] = [randomUUID(), randomUUID()];
await send(ledger.ID, op("contact", early, { ...person("Ida", lateBirth), Fields: { ...person("Ida", lateBirth).Fields, distinct: "Born late" } }),
  op("contact", earlyKept, { ...person("Ida", lateBirth), Fields: { ...person("Ida", lateBirth).Fields, distinct: "Born late too" } }));
await moveAndMerge(early, earlyKept, 200);
// The reason goes into each booking moved: one too long for it is refused
// before anything moves.
assert.match(await call("contacts/merge", { From: bareOther, To: bare, Reason: "x".repeat(501), Seen: [] }, 422, {}), /500 characters/);
// A contact a merge under way moves bookings to stays until that merge
// ends: it can be neither archived nor merged away.
const [held, holder] = [randomUUID(), randomUUID()];
await send(ledger.ID, op("contact", held, { Label: "Held " + tag }), op("contact", holder, { Label: "Holder " + tag }));
await send(ledger.ID, op("expense", randomUUID(), { Label: "Held expense " + tag, Amount: 100, Contact: held, Method: "Bar" }));
const heldSeen = (await call("contacts/usage?contact=" + held)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
await call("contacts/merge", { From: held, To: holder, Reason: "Invented merge", Seen: heldSeen, Begin: true }, 200, {});
assert.match(await send(ledger.ID, { ...op("contact", holder, { Label: "Holder " + tag, Retired: true, Fields: { lifecycle: "Archiviert", lifecycleReason: "Invented archive" } }), Base: 1 })
  .then(() => "accepted", (error) => error.message), /merge with this contact began/);
assert.match(await send(ledger.ID, { ...op("contact", held, { Label: "Held " + tag, Retired: true, Fields: { lifecycle: "Archiviert", lifecycleReason: "Invented archive" } }), Base: 1 })
  .then(() => "accepted", (error) => error.message), /merge with this contact began/);
assert.match(await call("contacts/merge", { From: holder, To: bare, Reason: "Invented merge", Seen: [] }, 409, {}), /Finish the merge of Held/);
// A merge of a merge: the duplicates merged before take the identifier
// the contact kept gives the one merged now.
const [first1, second1, third1] = [randomUUID(), randomUUID(), randomUUID()];
const hanna = (distinct) => ({ ...person("Hanna", "1966-04-05"), Fields: { ...person("Hanna", "1966-04-05").Fields, distinct } });
await send(ledger.ID, op("contact", first1, hanna("First entry")), op("contact", second1, hanna("Second entry")), op("contact", third1, hanna("Third entry")));
const lookup = (Kontakt) => ({ Kontakt, VBPK: key(), Geburtsdatum: "1966-04-05", Vorname: "Hanna", Nachname: "Invented " + tag });
assert.equal((await command("vbPK", { Keys: [lookup(first1), lookup(third1)] })).stored, 2);
await merge(first1, second1);
await merge(second1, third1);
const hannas = (await call("online?event=" + ledger.ID, {}, 200, { ...donor, "X-Bonfire-Event": ledger.ID })).entries;
const thirdKey = hannas.find((r) => r.ID === third1).Data.Fields.vbpk;
assert.deepEqual([first1, second1].map((id) => hannas.find((r) => r.ID === id).Data.Fields.vbpk), [thirdKey, thirdKey]);
// A booking the browser did not see stops the merge.
assert.match(await call("contacts/merge", { From: cara, To: fourth, Reason: "Invented merge", Seen: [] }, 409, {}), /changed meanwhile/);
// The duplicate's identifier was reported, the kept one's never was: the kept contact takes it.
assert.equal((await merge(cara, fourth)).moved, true);
// The duplicate is archived with a link to the contact kept; a booking may not name it again.
const archived = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === cara);
assert.equal(archived.Data.Retired, true);
assert.equal(archived.Data.Fields.mergedInto, fourth);
await call("online?event=" + ledger.ID, { Ops: [op("donation", randomUUID(), { Label: "Invented gift", Amount: 500, Contact: cara })] }, 409, { ...donor, "X-Bonfire-Event": ledger.ID });
// A contact kept without an identifier takes the duplicate's.
assert.equal((await merge(dora, twin)).moved, true);
// A duplicate looked up on its own got another encrypted value: it takes the kept one's.
const third = randomUUID();
await send(ledger.ID, op("contact", third, { ...person("Dora", "1960-07-08"), Fields: { ...person("Dora", "1960-07-08").Fields, distinct: "Entered a third time" } }));
assert.equal((await command("vbPK", { Keys: [{ Kontakt: third, VBPK: key(), Geburtsdatum: "1960-07-08", Vorname: "Dora", Nachname: "Invented " + tag }] })).stored, 1);
assert.equal((await merge(third, twin)).moved, false);
// Another person, by the date of birth, never takes it.
await send(ledger.ID, op("contact", otherDora, { ...person("Dora", "1985-11-12"), Fields: { ...person("Dora", "1985-11-12").Fields, distinct: "Born elsewhere" } }));
assert.equal((await merge(twin, otherDora)).moved, false);
// Read with donor access, which alone sees the identifiers.
const contactsNow = (await call("online?event=" + ledger.ID, {}, 200, { ...donor, "X-Bonfire-Event": ledger.ID })).entries;
assert.equal(contactsNow.find((r) => r.ID === third).Data.Fields.vbpk, keys[dora]);
assert.equal(contactsNow.find((r) => r.ID === twin).Data.Fields.vbpk, keys[dora]);
assert.equal(contactsNow.find((r) => r.ID === fourth).Data.Fields.vbpk, keys[cara]);
assert.equal(contactsNow.find((r) => r.ID === otherDora).Data.Fields.vbpk, undefined);
// The approved export also gives the federation's sheet its data.
const released = JSON.parse((await command("Datei", { Report: run.report })).datei);
assert.equal(released.Spenden.find((l) => l.Kontakt === anna).Person.Geburtsdatum, "1970-01-02");

// The same through the page: a donor without an identifier is looked up,
// the result read back, and the approved export gives both files.
const eve = randomUUID();
await send(ledger.ID, op("contact", eve, person("Eve", "2000-09-10")));
await send(ledger.ID, donation(gift(eve, 2500)));
// An anonymous donation of another workspace, under the ID of a booking of
// this one, is named by its workspace and not corrected here.
const side = await call("events", { Year: fiscal.ID, Name: "Tax office side " + far, Starts: day, Ends: day });
await send(side.ID, op("donation", gifts[1].target, { Label: "Gift " + tag, Amount: 300, Method: "Bar", Status: "Anonym", Fields: { reporting: period } }));
let pageRun;
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage({ acceptDownloads: true });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(disposableURL() + "/#" + encodeURIComponent("Datenaustausch") + "/" + fiscal.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.getByRole("button", { name: "Unlock reporting data for this session" }).click();
  await page.locator("form#donorLoad [name=period]").fill(period);
  await page.locator("form#donorLoad button:not([type=button])").click();
  await page.getByRole("heading", { name: "Tax office" }).waitFor();
  const sideRow = page.locator("table", { has: page.locator("caption", { hasText: "Excluded donations" }) }).locator("tr", { hasText: "Tax office side " + far });
  await sideRow.waitFor();
  assert.equal(await sideRow.getByRole("button", { name: "Correct" }).count(), 0);
  const lookup = page.locator("form#registerLookup");
  await lookup.locator("[name=contact]").fill("Invented Treasurer 0000");
  await lookup.locator("[name=email]").fill("treasurer@example.invalid");
  await lookup.locator("[name=vkz]").fill("XFW-" + tag);
  const fetched = async (trigger) => {
    const [file] = await Promise.all([page.waitForEvent("download"), trigger()]);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  const csv = await fetched(() => lookup.locator("button:not([type=button])").click());
  assert.equal(csv.name, "BPK_XFW-" + tag + "_" + period + ".csv");
  const text = csv.bytes.toString("utf8");
  assert.match(text, /VERSCHLÜSSELTEBPK=BMF\+SA/);
  assert.ok(text.includes(eve + ";Invented " + tag + ";Eve;10.09.2000;4020"));
  assert.ok(!text.includes(anna));
  const result = text.split("\r\n").filter((l) => l.startsWith("LAUFNR") || l.startsWith(eve))
    .map((l, i) => l + (i ? ";ZMR;" + key() + ";" : ";REGISTER;VBPK_FÜR=BMF+SA;ZUSATZINFO")).join("\r\n");
  await page.locator("form#registerResult [name=file]").setInputFiles({ name: "result_VERSCHL_BPK.csv", mimeType: "text/csv", buffer: Buffer.from(result) });
  await page.locator("form#registerResult button:not([type=button])").click();
  await page.getByText("1 identifiers read; 1 contacts received one.").waitFor();
  const tax = page.locator("form#taxFile");
  await tax.locator("[name=report]").selectOption(run.report);
  await tax.locator("[name=format]").selectOption("sheet");
  const sheet = await fetched(() => tax.locator("button:not([type=button])").click());
  assert.equal(sheet.name, "Spenden-" + period + ".xlsx");
  const rows = strFromU8(unzipSync(new Uint8Array(sheet.bytes))["xl/worksheets/sheet1.xml"]);
  assert.match(rows, /<t>Spender Geb\.Datum<\/t>/);
  // Bert's own row carries his total.
  const bertRow = rows.match(/<row\b[^>]*>(?:(?!<\/row>).)*<t>Bert<\/t>(?:(?!<\/row>).)*<\/row>/s)?.[0] || "";
  assert.ok(bertRow.includes("<v>40.00</v>"), bertRow);
  await tax.locator("[name=format]").selectOption("xml");
  const xml = await fetched(() => page.locator("form#taxFile button:not([type=button])").click());
  assert.match(xml.bytes.toString("utf8"), /<Zeitraum>/);
  const answered = /<MessageRefId>([^<]+)<\/MessageRefId>/.exec(xml.bytes.toString("utf8"))[1];
  // A protocol counts once the run is recorded as transmitted.
  assert.match(await command("Protokoll", { File: protocol(answered, "OK") }, 422), /Record the transmission/);
  // The transmission names the file uploaded, chosen each time: none is
  // taken for it.
  await page.getByRole("button", { name: "Add review note" }).click();
  const decision = page.locator("dialog[open] form#donorDecision");
  await decision.locator("[name=step]").selectOption("Übermittelt");
  assert.equal(await decision.locator("[name=file]").inputValue(), "");
  await decision.locator("[name=reason]").fill("Invented upload note");
  await decision.locator("button:not([type=button])").click();
  await page.getByText("Select the file uploaded to FinanzOnline, or None.").waitFor();
  await decision.locator("[name=file]").selectOption(answered);
  // The refresh after the record fails once, its file list after the
  // history came: sent again, the same form refreshes only, and the
  // transmission is recorded once.
  let refreshes = 0;
  await page.route("**/api/donation-reports*", (route) =>
    route.request().postDataJSON()?.Action === "Dateien" && refreshes++ === 0 ? route.abort("failed") : route.continue());
  await decision.locator("button:not([type=button])").click();
  await page.locator("dialog[open] .entry-error").filter({ hasText: /\S/ }).waitFor();
  await decision.locator("button:not([type=button])").click();
  await decision.waitFor({ state: "detached" });
  await page.unroute("**/api/donation-reports*");
  const transmissions = (await command("Verlauf")).filter((h) => h.id === run.report && h.status === "Übermittelt");
  assert.equal(transmissions.length, 1);
  await page.locator("form#taxProtocol [name=file]").setInputFiles({ name: "protocol.xml", mimeType: "application/xml", buffer: Buffer.from(protocol(answered, "OK")) });
  await page.locator("form#taxProtocol button:not([type=button])").click();
  await page.getByText("Protocol read: FinanzOnline accepted every record.").waitFor();
  // Once its protocol is read, the run's transmission stays as recorded,
  // and the page no longer offers to record it again.
  assert.match(await run.step("Übermittelt", { MessageRef: answered }, 422), /read already/);
  await page.getByRole("button", { name: "Add review note" }).click();
  assert.deepEqual(await page.locator("dialog[open] form#donorDecision [name=step] option").evaluateAll((o) => o.map((x) => x.value)), ["Bestätigt", "Korrektur"]);
  await decision.locator("[name=step]").selectOption("Korrektur");
  await decision.locator("[name=reason]").fill("Invented correction note");
  await decision.locator("button:not([type=button])").click();
  await decision.waitFor({ state: "detached" });
  // A new review whose file list fails after the history named its run:
  // sent again, the same form refreshes only, and the run is reviewed once.
  await page.getByRole("button", { name: "Add review note" }).click();
  await decision.locator("[name=step]").selectOption("Geprüft");
  await decision.locator("[name=reason]").fill("Invented review note");
  let lists = 0;
  await page.route("**/api/donation-reports*", (route) =>
    route.request().postDataJSON()?.Action === "Dateien" && lists++ === 0 ? route.abort("failed") : route.continue());
  await decision.locator("button:not([type=button])").click();
  await page.locator("dialog[open] .entry-error").filter({ hasText: /\S/ }).waitFor();
  await decision.locator("button:not([type=button])").click();
  await decision.waitFor({ state: "detached" });
  await page.unroute("**/api/donation-reports*");
  const reviewed = (await command("Verlauf")).at(-1);
  assert.equal(reviewed.status, "Geprüft");
  assert.notEqual(reviewed.id, run.report);
  pageRun = reviewed.id;
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
// The second run's file was transmitted and corrected on the page, and a
// new run reviewed there. Bert's date of birth is then corrected, which
// clears his identifier until a new lookup: no file is built that would
// cancel his total, until the new lookup is read in.
await command("Korrektur", { Report: pageRun, Request: randomUUID(), Reason: "Invented review note" });
const bertNow = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === bert);
await send(ledger.ID, op("contact", bert, { ...person("Bert", "1980-03-05"), Note: "Invented correction" }, bertNow.Revision));
let pending = await review();
assert.match(await command("FinanzOnline", { Report: pending.report }, 422), /has no identifier now/);
keys[bert] = key();
born[bert] = "1980-03-05";
assert.equal((await command("vbPK", { Keys: [line(bert)] })).stored, 1);
await pending.step("Korrektur");
pending = await review();
const relooked = await command("FinanzOnline", { Report: pending.report });
// His new lookup is a new encrypted identifier: the old reference is
// cancelled and he is reported again under a new one, with the same total.
const relookedRecords = records(relooked.datei);
assert.deepEqual(relookedRecords.filter((r) => r.ref === refs[bert]).map((r) => r.type), ["S"]);
assert.equal(byKey(relookedRecords, bert)?.type, "E");
// A reported donor whose date of birth is cleared leaves the snapshot for
// incomplete details; the file still waits instead of cancelling her.
const annaNow = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === anna);
const annaFields = { ...person("Anna", "").Fields };
delete annaFields.birth;
await send(ledger.ID, op("contact", anna, { Label: person("Anna", "").Label, Fields: annaFields, Note: "Invented correction" }, annaNow.Revision));
await pending.step("Korrektur");
const cleared = await review();
assert.match(await command("FinanzOnline", { Report: cleared.report }, 422), /has no identifier now/);
// Anna gets her details and identifier back, so a later run of the same
// period starts from a complete donor.
await send(ledger.ID, op("contact", anna, { ...person("Anna", "1970-01-02"), Note: "Invented correction" }, annaNow.Revision + 1));
assert.equal((await command("vbPK", { Keys: [line(anna)] })).stored, 1);
await cleared.step("Korrektur");
// A booking's ID is unique only within its workspace: a new donation in
// another workspace under the ID of Anna's reported gift, from a donor still
// without an identifier, is not taken for hers, so the file still holds
// Anna's record and does not cancel it.
const other = await call("events", { Year: fiscal.ID, Name: "Tax office other " + far, Starts: day, Ends: day });
const fay = randomUUID();
await send(ledger.ID, op("contact", fay, person("Fay", "1975-09-10")));
await send(other.ID, op("donation", gifts[0].target, { Label: "Gift " + tag, Amount: 900, Contact: fay, Method: "Bar", Fields: { reporting: period } }));
// Two contacts of one name and date of birth with different identifiers do
// not hold the file back: FinanzOnline tells one person from two, and the
// page says what its protocol may then reject.
const [jana1, jana2] = [randomUUID(), randomUUID()];
const jana = (distinct) => ({ ...person("Jana", "1977-08-09"), Fields: { ...person("Jana", "1977-08-09").Fields, distinct } });
await send(ledger.ID, op("contact", jana1, jana("First Jana")), op("contact", jana2, jana("Second Jana")));
await command("vbPK", { Keys: [jana1, jana2].map((Kontakt) => ({ Kontakt, VBPK: key(), Geburtsdatum: "1977-08-09", Vorname: "Jana", Nachname: "Invented " + tag })) });
await send(ledger.ID, ...[jana1, jana2].map((Contact) => op("donation", randomUUID(), { Label: "Gift " + tag, Amount: 2500, Contact, Method: "Bar", Fields: { reporting: period } })));
const reused = await review();
const reusedFile = await command("FinanzOnline", { Report: reused.report });
assert.equal(reusedFile.GleicherSpender, true);
assert.ok(!records(reusedFile.datei).some((r) => r.ref === refs[anna] && r.type === "S"));
// A year reported with files from here is not recorded as sent through the
// federation's sheet as well.
assert.match(await reused.step("Übermittelt", {}, 422), /with a file from here/);
// A donation of a closed workspace given another donor after the approval
// holds the run's file back: its donor is no longer the donation's.
const closing = await call("events", { Year: fiscal.ID, Name: "Tax office closed " + far, Starts: day, Ends: day });
const lateGift = randomUUID();
await send(closing.ID, op("donation", lateGift, { Label: "Gift " + tag, Amount: 1500, Contact: jana1, Method: "Bar", Fields: { reporting: period } }));
await send(closing.ID, op("opening", randomUUID(), { Label: "Opening", Amount: 0 }), op("actual", randomUUID(), { Label: "Observed balance", Amount: 1500 }));
await call("online?event=" + closing.ID, { Action: "Abschluss" });
await reused.step("Korrektur");
const approved = await review();
const linkKey = "donor-link:" + createHash("sha256").update(closing.ID + "|" + lateGift).digest("hex").slice(0, 32);
await send(ledger.ID, op("donor-link", linkKey, { Label: "Donor assignment", Contact: jana2, Reference: lateGift, Note: "Invented reassignment",
  Fields: { workspace: closing.ID, revision: "1" } }));
assert.match(await command("FinanzOnline", { Report: approved.report }, 422), /or its donor changed/);
await approved.step("Korrektur");
// A run approved with the assigned donor: reopening the workspace suspends
// the assignment, and the donation falls back to the booking's donor.
const assigned = await review();
await call("manage", { Action: "reopen", Reason: "Invented correction" }, 200, { "X-Bonfire-Event": closing.ID });
assert.match(await command("FinanzOnline", { Report: assigned.report }, 422), /assignment rests while the workspace/);
await assigned.step("Korrektur");
// While the workspace is open the review reads the booking alone, a passing
// state: no run is approved on it, so neither a file nor the federation's
// sheet can lower what was reported.
const whileOpen = await command("Vorschau");
assert.match(await command("Geprüft", { Report: randomUUID(), Request: randomUUID(), Reason: "Invented review note", Digest: whileOpen.sha256 }, 422),
  /assignment rests while the workspace/);
// A booking corrected in the open workspace ends the assignment: the next run
// reads the booking's donor, and the file no longer waits for the workspace.
await send(closing.ID, { ...op("donation", lateGift, { Label: "Gift " + tag, Amount: 1500, Contact: jana2, Method: "Bar", Note: "Invented correction", Fields: { reporting: period } }), Base: 1 });
// A donation left out for want of a donor that gains one after the approval
// may be reportable now: the run's file is held back as well.
const unnamed = await call("events", { Year: fiscal.ID, Name: "Tax office bare " + far, Starts: day, Ends: day });
const bareGift = randomUUID();
await send(unnamed.ID, op("donation", bareGift, { Label: "Gift " + tag, Amount: 800, Method: "Bar", Fields: { reporting: period } }),
  op("opening", randomUUID(), { Label: "Opening", Amount: 0 }), op("actual", randomUUID(), { Label: "Observed balance", Amount: 800 }));
await call("online?event=" + unnamed.ID, { Action: "Abschluss" });
const omitting = await review();
const bareKey = "donor-link:" + createHash("sha256").update(unnamed.ID + "|" + bareGift).digest("hex").slice(0, 32);
await send(ledger.ID, op("donor-link", bareKey, { Label: "Donor assignment", Contact: jana2, Reference: bareGift, Note: "Invented assignment",
  Fields: { workspace: unnamed.ID, revision: "1" } }));
assert.match(await command("FinanzOnline", { Report: omitting.report }, 422), /or its donor changed/);
await omitting.step("Korrektur");
// So does a booking corrected in its open workspace: a donation left out for
// want of a donor that names one now.
const plainGift = randomUUID();
await send(ledger.ID, op("donation", plainGift, { Label: "Gift " + tag, Amount: 600, Method: "Bar", Fields: { reporting: period } }));
const unchanged = await review();
await send(ledger.ID, op("donation", plainGift, { Label: "Gift " + tag, Amount: 600, Contact: jana1, Method: "Bar", Note: "Invented correction", Fields: { reporting: period } }, 1));
assert.match(await command("FinanzOnline", { Report: unchanged.report }, 422), /or its donor changed/);
await unchanged.step("Korrektur");
// A donation the last file transmitted whose booking names no donor now
// holds the file back: the file would lower that donor's total by an
// omission nobody chose.
const bertGift = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === gifts[2].target);
await send(ledger.ID, { ...donation({ ...gifts[2], Amount: bertGift.Data.Amount, Contact: "" }, { Note: "Invented correction" }), Base: bertGift.Revision });
const noDonor = await review();
assert.match(await command("FinanzOnline", { Report: noDonor.report }, 422), /reported before has no donor now/);
await noDonor.step("Korrektur");
await send(ledger.ID, { ...donation({ ...gifts[2], Amount: bertGift.Data.Amount }, { Note: "Invented correction" }), Base: bertGift.Revision + 1 });
// A run approved as the bookings stand builds its file.
const settled = await review();
assert.ok((await command("FinanzOnline", { Report: settled.report })).datei);
await settled.step("Korrektur");
// A donor merged after the approval is still the same person: the merge the
// server recorded joins the two, so the run's file is built.
const [kim, kimKept] = [randomUUID(), randomUUID()];
const kima = (distinct) => ({ ...person("Kim", "1972-03-04"), Fields: { ...person("Kim", "1972-03-04").Fields, distinct } });
await send(ledger.ID, op("contact", kim, kima("First entry")), op("contact", kimKept, kima("Second entry")));
assert.equal((await command("vbPK", { Keys: [{ Kontakt: kim, VBPK: key(), Geburtsdatum: "1972-03-04", Vorname: "Kim", Nachname: "Invented " + tag }] })).stored, 1);
const kimGift = randomUUID();
const kimDonation = (Contact) => ({ Label: "Gift " + tag, Amount: 900, Contact, Method: "Bar", Fields: { reporting: period } });
await send(ledger.ID, op("donation", kimGift, kimDonation(kim)));
const beforeMerge = await review();
// The merge moves the donation to the contact kept, as the page does.
const kimSeen = (await call("contacts/usage?contact=" + kim)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
assert.deepEqual(await call("contacts/merge", { From: kim, To: kimKept, Reason: "Invented merge", Seen: kimSeen, Begin: true }, 200, {}), { begun: true });
await send(ledger.ID, { ...op("donation", kimGift, { ...kimDonation(kimKept), Note: "Invented merge" }), Base: 1 });
assert.equal((await call("contacts/merge", { From: kim, To: kimKept, Reason: "Invented merge", Seen: [] }, 200, {})).moved, true);
const kimNow = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === kimGift);
assert.equal(kimNow.Data.Contact, kimKept);
assert.ok((await command("FinanzOnline", { Report: beforeMerge.report })).datei);
await beforeMerge.step("Korrektur");
// Restored, the duplicate is a donor of its own again: a donation moved back
// to it after the approval holds the run's file back.
const onKept = await review();
const asDonor = { ...donor, "X-Bonfire-Event": ledger.ID };
const kimRow = (await call("online?event=" + ledger.ID, {}, 200, asDonor)).entries.find((r) => r.ID === kim);
const restored = kima("First entry");
await send(ledger.ID, op("contact", kim, { ...restored, Fields: { ...restored.Fields, lifecycle: "Wiederhergestellt", lifecycleReason: "Invented restore" } }, kimRow.Revision));
assert.notEqual((await call("online?event=" + ledger.ID, {}, 200, asDonor)).entries.find((r) => r.ID === kim).Data.Retired, true);
await send(ledger.ID, { ...op("donation", kimGift, { ...kimDonation(kim), Note: "Invented correction" }), Base: 2 });
assert.equal((await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === kimGift).Data.Contact, kim);
assert.match(await command("FinanzOnline", { Report: onKept.report }, 422), /or its donor changed/);
await onKept.step("Korrektur");
// A reported donation whose amount changed since the approval holds the file
// back, and so does one moved to another reporting year.
const amounts = await review();
await send(ledger.ID, op("donation", plainGift, { Label: "Gift " + tag, Amount: 700, Contact: jana1, Method: "Bar", Note: "Invented correction", Fields: { reporting: period } }, 2));
assert.match(await command("FinanzOnline", { Report: amounts.report }, 422), /or its donor changed/);
await amounts.step("Korrektur");
const moved = await review();
await send(ledger.ID, op("donation", plainGift, { Label: "Gift " + tag, Amount: 700, Contact: jana1, Method: "Bar", Note: "Invented correction", Fields: { reporting: federal } }, 3));
assert.match(await command("FinanzOnline", { Report: moved.report }, 422), /or its donor changed/);
await moved.step("Korrektur");
// A year reported with the federation sheet stays with it: a file from here
// would report every donor a second time, and no transmission with one is
// recorded.
const viaSheet = async () => {
  const report = randomUUID(), now = await command("Vorschau", { Period: federal });
  const step = (Action, extra = {}, status = 200) => command(Action, { Period: federal, Report: report, Request: randomUUID(), Reason: "Invented review note", Digest: now.sha256, ...extra }, status);
  await step("Geprüft");
  await step("Exportiert");
  return step;
};
const sheetRun = await viaSheet();
await sheetRun("Übermittelt");
await sheetRun("Korrektur");
const afterSheet = await viaSheet();
assert.match(await afterSheet("FinanzOnline", {}, 422), /federation sheet/);
assert.match(await afterSheet("Übermittelt", { MessageRef: "0".repeat(32) }, 422), /federation sheet/);
console.log("PASS donation data for the tax office: identifiers, references and E/A/S records");
