import assert from "node:assert/strict";
import test from "node:test";
import { bankInflow, onBank, toldWith } from "../web/bank-entry.js";
import { comparable, matchLines, natureOf, numbersIn, ownWords, recogniser, settledBy, tellingWords } from "../web/bank-match.js";

// Every name, number and amount is invented.
const booking = (ID, Kind, Date, Amount, more = {}) => ({ ID, Kind, Data: { Date, Amount, Label: "Synthetic", ...more } });
const from = (issuer, more = {}) => ({ Fields: { issuer }, ...more });
const line = (date, cents, party = "", text = "", more = {}) => ({ date, cents, party, text, reference: "", iban: "", ...more });
const year = { since: "2030-01-01", until: "2030-12-31" };
/** What each line stands for: a booking's ID, with "?" where the page asks. */
function found(lines, rows, { account = "", own = new Set(), ...known } = {}) {
  const pairs = matchLines(lines, comparable(rows, own, account), { span: year, own, ...known });
  return lines.map((each) => { const pair = pairs.get(each); return pair ? pair.entry.id + (pair.sure ? "" : "?") : ""; });
}

test("a line stands for the booking its number, name or account tells", () => {
  const rows = [
    booking("fuel", "expense", "2030-03-01", 11260, from("Sample Fuels")), booking("other-fuel", "expense", "2030-03-02", 11260, from("Another Station")),
    booking("invoice", "expense", "2030-03-01", 20000, { Label: "Helmets", Fields: { receipt: "RE-2030/117" } }), booking("no-invoice", "expense", "2030-03-09", 20000, { Label: "Hoses" }),
    booking("member", "income", "2030-03-05", 5000, { Label: "Gift Eva Sample" }),
  ];
  assert.deepEqual(found([
    line("2030-03-03", -11260, "SAMPLE FUELS GmbH", "Thank you"), line("2030-03-03", -11260, "Another Station", ""),
    // The number, however it is written, before a nearer booking of the amount.
    line("2030-03-10", -20000, "Helmet maker", "Invoice re 2030-117"), line("2030-03-06", 5000, "Sample Eva", "gift"),
  ], rows), ["fuel", "other-fuel", "invoice", "member"]);
  // The partner's account tells it too, through its contact as well.
  const contact = { ID: "c", Kind: "contact", Data: { Label: "Helmet maker", Fields: { iban: "AT48 3200 0000 1234 5864" } } };
  assert.deepEqual(found([line("2030-03-10", -20100, "HM Trading", "", { iban: "AT483200000012345864" })], [contact, booking("paid", "expense", "2030-03-09", 20100, { Contact: "c" })]), ["paid"]);
  // An invoice BONFIRE issued: the payment of its claim names its number.
  const claimed = [{ ID: "claim", Kind: "sponsorship", Data: { Label: "Banner", Amount: 30000 } }, { ID: "sheet", Kind: "original", Data: { Number: "2030-0042", Reference: "claim" } }, booking("banner", "payment", "2030-03-08", 30000, { Reference: "claim" })];
  assert.deepEqual(found([line("2030-03-08", 30000, "Unknown payer", "Rechnung 2030-0042")], claimed), ["banner"]);
});

test("amount and direction have to be the same, and a cash booking is none of the bank's", () => {
  const rows = [booking("in", "income", "2030-04-01", 1873), booking("cash", "expense", "2030-04-01", 2991, { Method: "Bar" }), booking("gone", "expense", "2030-04-01", 3112, { Retired: true }), booking("claim", "sponsorship", "2030-04-01", 4119)];
  assert.deepEqual(found([line("2030-04-01", -1873), line("2030-04-01", -2991), line("2030-04-01", -3112), line("2030-04-01", 4119), line("2030-04-01", 1874)], rows), ["", "", "", "", ""]);
  assert.deepEqual(found([line("2030-04-01", 1873)], rows), ["in"]);
  // Looking for it by hand finds the cash booking: its method may be wrong.
  assert.deepEqual([onBank(rows[1], ""), onBank(rows[1], "", true)], [false, true]);
});

test("an amount nothing else has is enough where nobody is named, a common one is asked about", () => {
  const rare = [booking("rare", "expense", "2030-05-02", 4873)], common = [booking("common", "expense", "2030-05-02", 5000)];
  assert.deepEqual(found([line("2030-05-04", -4873, "", "Card payment")], rare), ["rare"]);
  assert.deepEqual(found([line("2030-05-04", -5000, "", "Card payment")], common), ["common?"]);
  // Two of the amount: neither is sure.
  assert.deepEqual(found([line("2030-05-04", -4873)], [...rare, booking("again", "expense", "2030-05-05", 4873)]), ["again?"]);
  // Each names somebody else: that is asked, rare as the amount is.
  assert.deepEqual(found([line("2030-05-04", -4873, "Sample Shop")], [booking("else", "expense", "2030-05-02", 4873, from("Another Station"))]), ["else?"]);
  // Three weeks apart it is asked, after two months it is none.
  assert.deepEqual(found([line("2030-05-27", -4873)], rare), ["rare?"]);
  assert.deepEqual(found([line("2030-07-10", -4873, "Sample Fuels")], [booking("old", "expense", "2030-05-02", 4873, from("Sample Fuels"))]), [""]);
  // A common amount more than a month apart needs a name.
  assert.deepEqual(found([line("2030-06-10", -5000)], common), [""]);
});

test("two that share a word with the line are asked about, one alone is not", () => {
  const each = line("2030-05-04", -4873, "Sample Estates", "Heating May"), labelled = (...labels) => labels.map((Label, i) => booking("b" + (i + 1), "expense", "2030-05-0" + (i + 1), 4873, { Label }));
  assert.deepEqual(found([each], labelled("Heating oil", "Heating repair")), ["b2?"]);
  assert.deepEqual(found([each], labelled("Heating oil", "Helmets")), ["b1"]);
  // So are two lines that share it with one booking.
  assert.deepEqual(found([each, { ...each, date: "2030-05-09" }], labelled("Heating oil")), ["b1?", ""]);
});

test("where two fit alike and one of them is left over, the page asks which one it is", () => {
  const twice = (...labels) => labels.map((Label, i) => booking("b" + (i + 1), "expense", "2030-05-03", 1000, { Label, ...from("Sample Fuels") }));
  const at = (text) => line("2030-05-04", -1000, "Sample Fuels", text);
  assert.deepEqual(found([at("")], twice("Diesel", "Diesel")), ["b1?"]);
  assert.deepEqual(found([at("")], twice("Diesel", "Petrol")), ["b1?"]);
  assert.deepEqual(found([at(""), at("")], twice("Diesel")), ["b1?", ""]);
  // Each has a line of its own, or one of them says more of what the line does.
  assert.deepEqual(found([at(""), at("")], twice("Diesel", "Petrol")), ["b1", "b2"]);
  assert.deepEqual(found([at("Petrol")], twice("Diesel", "Petrol")), ["b2"]);
  // The one that is left over is nearer to another day.
  assert.deepEqual(found([at("")], [...twice("Diesel"), booking("later", "expense", "2030-05-08", 1000, from("Sample Fuels"))]), ["b1"]);
});

test("a monthly amount goes to the booking of its month, and each booking to one line", () => {
  const rows = ["2030-01-31", "2030-02-28", "2030-03-31"].map((date, i) => booking("rent-" + (i + 1), "expense", date, 25000, from("Sample Estates")));
  const lines = ["2030-02-01", "2030-03-01", "2030-04-01"].map((date) => line(date, -25000, "Sample Estates"));
  assert.deepEqual(found(lines, rows), ["rent-1", "rent-2", "rent-3"]);
  // A fourth line has no booking left: nearly three months after the first one it is missing.
  assert.deepEqual(found([...lines, line("2030-04-15", -25000, "Sample Estates")], rows)[3], "");
});

test("a booking before the statement may belong to the one before it", () => {
  const rows = [booking("december", "expense", "2029-12-30", 3517, from("Sample Fuels"))], lines = [line("2030-01-02", -3517, "Sample Fuels")];
  assert.deepEqual(found(lines, rows), ["december?"]);
  // Where that one was compared and left the booking over, it is sure; so it is where a number says so.
  assert.deepEqual(found(lines, rows, { compared: [{ since: "2029-12-01", until: "2029-12-31" }] }), ["december"]);
  const numbered = [booking("december", "expense", "2029-12-30", 3517, { Fields: { issuer: "Sample Fuels", receipt: "RE 2029-5518" } })];
  assert.deepEqual(found([line("2030-01-02", -3517, "Sample Fuels", "RE 2029-5518")], numbered), ["december"]);
});

test("a pair somebody said no to is not proposed again, and no weaker one in its place", () => {
  const rows = [booking("first", "expense", "2030-06-01", 4871), booking("second", "expense", "2030-06-20", 4871, from("Sample Fuels"))], each = line("2030-06-02", -4871, "Sample Fuels");
  const no = (...ids) => ({ refused: (_, { id }) => ids.includes(id), doubted: () => true });
  assert.deepEqual(found([each], rows), ["second"]);
  assert.deepEqual(found([each], rows, no("second")), [""]);
  assert.deepEqual(found([each], rows, { asks: () => true }), ["second?"]);
});

test("a movement between accounts counts by the side the account is on", () => {
  const move = (ID, Kind, more) => booking(ID, Kind, "2030-04-01", 1000, more);
  const toBank = move("in", "transfer", { Account: "cash", To: "bank" }), fromBank = move("out", "transfer", { Account: "bank", To: "cash" });
  assert.deepEqual([bankInflow(toBank, "bank"), bankInflow(fromBank, "bank")], [true, false]);
  const at = (cents, ...rows) => found([line("2030-04-01", cents)], rows, { account: "bank" });
  assert.deepEqual([at(1000, toBank, fromBank), at(-1000, toBank, fromBank)], [["in?"], ["out?"]]);
  // A provider's payout to the bank and cash taken from it to a till count the same way; without accounts a payout counts by its kind.
  const payout = move("payout", "payout", { Account: "clearing", To: "bank" }), supply = move("supply", "supply", { Account: "bank", To: "till", Wallet: "till" });
  assert.deepEqual([bankInflow(payout, "bank"), bankInflow(supply, "bank"), bankInflow(payout, "")], [true, false, true]);
  assert.deepEqual([at(1000, payout, supply), at(-1000, payout, supply)], [["payout?"], ["supply?"]]);
  // On an account only what is booked there counts, and without accounts no transfer stands on the bank's statement.
  const list = [booking("giro", "expense", "2030-04-01", 1000, { Account: "bank", Method: "Bar" }), booking("savings", "expense", "2030-04-01", 1000, { Account: "savings" })];
  assert.deepEqual(list.map((each) => onBank(each, "bank")), [true, false]);
  assert.equal(onBank(toBank, ""), false);
});

test("a line is told along with the one booking its form saved for it", () => {
  const entering = (Amount, Account = "") => ({
    line: { Mark: "line:a", Event: "ledger", Entry: "", Reason: "", Day: "2030-04-01", Amount, Was: "" },
    says: { Account, File: "file", Since: "2030-04-01", Until: "2030-04-30", Marks: ["line:a", "line:b"], Settled: [{ Mark: "line:b", Event: "", Entry: "", Reason: "cash", Day: "2030-04-02", Amount: 100, Was: "" }] },
  });
  const donor = { ID: "donor", Kind: "contact", Data: { Label: "Eva Sample" } }, gift = booking("gift", "donation", "2030-04-03", 5000, { Method: "Bar" }), { line: own, says } = entering(5000);
  assert.deepEqual(toldWith(entering(5000), [donor, gift]), { ...says, Settled: [...says.Settled, { ...own, Entry: "gift" }] });
  // With another amount, the other way or as two bookings, none of it is the line's, nor is a claim or what goes to another account.
  const other = booking("other", "income", "2030-04-03", 5000), claim = booking("claim", "sponsorship", "2030-04-03", 5000), to = (To) => booking("move", "transfer", "2030-04-03", 5000, { Account: "till", To });
  assert.deepEqual([toldWith(entering(4999), [gift]), toldWith(entering(-5000), [gift]), toldWith(entering(5000), [gift, other]), toldWith(entering(5000), [claim]), toldWith(entering(5000, "bank"), [to("savings")])], Array(5).fill(null));
  assert.equal(toldWith(entering(5000, "bank"), [to("bank")]).Settled[1].Entry, "move");
});

test("names are compared as they are spoken, without what every transfer says", () => {
  assert.deepEqual(tellingWords("Rechnung Müller GmbH 2030"), ["muller"]);
  assert.deepEqual(tellingWords("MUELLER"), tellingWords("Müller"));
  assert.deepEqual(tellingWords("Spende an die Freiwillige Feuerwehr Sampletown", ownWords([{ ID: "organization", Kind: "organization", Data: { Label: "Freiwillige Feuerwehr Sampletown" } }])), []);
  const all = (text) => numbersIn(text).map(String);
  assert.deepEqual(all("am 12.04.2030 um 1930 Uhr, 2030/31"), []);
  const [number] = numbersIn("RE-2030/117");
  for (const said of ["RE 2030-117", "re2030117", "Rechnung RE-2030/117 vom"]) assert.ok(number.test(said), said);
  for (const said of ["RE-2030/1170", "2030/118"]) assert.ok(!number.test(said), said);
});

test("an open invoice or claim is told by its number, its name or its amount alone", () => {
  const open = (rows) => rows.map((row) => recogniser(rows, new Set())(row, row.Kind === "bill" ? -row.Data.Amount : row.Data.Amount));
  const bills = open([booking("bill-a", "bill", "2030-02-01", 48000, from("Sample Fuels", { Label: "RE-5512" })), booking("bill-b", "bill", "2030-02-02", 48000, from("Another Station"))]);
  const paid = (each, list) => { const { entry, told, several } = settledBy(each, list, new Set()); return [entry?.id || "", told, several]; };
  assert.deepEqual(paid(line("2030-03-01", -48000, "Another Station"), bills), ["bill-b", true, 1]);
  // A part of the amount only with the number.
  assert.deepEqual(paid(line("2030-03-01", -20000, "Sample Fuels", "RE 5512 first part"), bills), ["bill-a", true, 1]);
  assert.deepEqual(paid(line("2030-03-01", -20000, "Sample Fuels"), bills), ["", false, 0]);
  // Two of the amount and nothing said: the person tells. One alone is meant, though its words do not say so.
  assert.deepEqual(paid(line("2030-03-01", -48000), bills), ["", false, 2]);
  assert.deepEqual(paid(line("2030-03-01", -48000), bills.slice(0, 1)), ["bill-a", false, 1]);
  // Of two alike the one that is open longer, in whatever order they come.
  const alike = open(["2030-02-20", "2030-02-03"].map((date, i) => booking("bill-" + i, "bill", date, 9000, from("Sample Fuels"))));
  assert.deepEqual([alike, alike.toReversed()].map((list) => paid(line("2030-03-01", -9000, "Sample Fuels"), list)), [["bill-1", true, 1], ["bill-1", true, 1]]);
  // Money received pays no invoice of the brigade's.
  assert.deepEqual(paid(line("2030-03-01", 48000, "Sample Fuels"), bills), ["", false, 0]);
});

test("cash that changes places and a donation say so themselves", () => {
  const nature = (cents, text) => natureOf(line("2030-01-01", cents, "", text));
  assert.deepEqual([nature(50000, "Bareinzahlung"), nature(-20000, "Behebung Bankomat 14:05"), nature(-20000, "BARGELDBEHEBUNG")], ["cash", "cash", "cash"]);
  // A card payment at a cash register is none, nor is one that says it was made without cash, nor a donation the brigade gave.
  assert.deepEqual([nature(-2000, "Bankomat-Kartenzahlung Sample Shop"), nature(-2000, "Bargeldlose Zahlung"), nature(5000, "Spende Herbst"), nature(-5000, "Spende Herbst"), nature(5000, "Fee")], ["", "", "donation", "", ""]);
});
