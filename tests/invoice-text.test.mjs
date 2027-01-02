// What an incoming invoice says of itself: what is taken from its payment code
// and from the text of its PDF, and what is left for the person because it
// could be read in two ways. Every company, number and account is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { epcPayload } from "../web/epc.js";
import { ibansIn } from "../web/iban.js";
import { issuerOf } from "../web/invoice-fields.js";
import { invoiceOf, invoiceText, payCode, wordsOn } from "../web/invoice-text.js";

const now = "2026-12-31", account = "AT611904300234573201", other = "DE89370400440532013000";
// A page as pdf.js gives it: one line below the other, " | " starts the next column.
const size = 10, view = [1, 0, 0, -1, 0, 800];
const item = (str, x, y) => ({ str, width: str.length * size * 0.5, transform: [size, 0, 0, size, x, 800 - y] });
const page = (...lines) => ({ view, items: lines.flatMap((line, i) => line.split(" | ").map((cell, j) => item(cell, 40 + j * 150, 60 + i * 14))) });
const words = (...pages) => pages.flatMap((lines, i) => wordsOn(i + 1, page(...lines)));
// What is said for sure: of several numbers or totals none is.
const sure = ({ numbers, totals, ...rest }) => ({ ...rest, number: numbers.length === 1 ? numbers[0] : "", cents: totals.length === 1 ? totals[0] : 0 });
const read = (...lines) => sure(invoiceText(words(lines), now));
const take = (key, wanted, ...lines) => assert.equal(read(...lines)[key], wanted, lines.join(" / "));

test("a whole invoice is read, on one page or two", () => {
  const all = { day: "2026-12-28", due: "2027-01-11", number: "2026-0412", cents: 48600, ibans: [account] };
  const top = ["Muster Brandschutz GmbH | Rechnungsnummer | 2026-0412", " | Rechnungsdatum | 28.12.2026", "Lieferung vom 20.12.2026"];
  const sum = ["Nettobetrag | 405,00", "20 % USt | 81,00", "Rechnungsbetrag EUR | 486,00", "Zahlbar bis 11.01.2027 auf AT61 1904 3002 3457 3201, BIC MUSTATWW"];
  assert.deepEqual(read(...top, ...sum), all);
  assert.deepEqual(sure(invoiceText(words([...top, "Übertrag | 100,00"], ["Rechnungsnummer 2026-0412, Seite 2", ...sum]), now)), all);
  // Written letter by letter, and with a line up the margin.
  const letters = page(...top, ...sum), apart = letters.items.flatMap(({ str, transform: [a, b, c, d, x, y] }) => [...str].map((ch, i) => ({ str: ch, width: size * 0.5, transform: [a, b, c, d, x + i * size * 0.5, y] })));
  const margin = { str: "Rechnungsdatum 01.01.2020", width: 90, transform: [0, size, -size, 0, 20, 400] };
  assert.deepEqual(sure(invoiceText(wordsOn(1, { view, items: [...apart, margin] }), now)), all);
  assert.deepEqual(read("Lieferschein", "3 Stück Schlauch"), { day: "", due: "", number: "", cents: 0, ibans: [] });
});

test("the invoice's own day, not that of an order or a delivery", () => {
  for (const line of ["Rechnungsdatum: 28.12.2026", "Re.-Datum 28.12.26", "Datum | 28. 12. 2026", "Ausgestellt am 28. Dezember 2026", "Rechnung Nr. 7 vom 28.12.2026", "vom 28.12.2026", "Bad Musterdorf, am 28. Dez. 2026", "Invoice date: 2026-12-28"])
    take("day", "2026-12-28", "Bestellung vom 12.12.2026", line, "Lieferdatum 24.12.2026", "Zahlbar bis 11.01.2027");
  // Captions on top of a table.
  take("day", "2026-12-28", "Rechnungsnr. | Datum | Lieferdatum", "4711 | 28.12.2026 | 20.12.2026");
  // Two of them, a day there is none of, and one far ahead.
  take("day", "", "Rechnungsdatum 28.12.2026", "Rechnungsdatum 27.12.2026");
  take("day", "", "Rechnungsdatum 31.02.2026");
  take("day", "", "Rechnungsdatum 28.12.2027");
  take("day", "", "Lieferdatum 24.12.2026", "Leistungszeitraum 01.12.2026 - 24.12.2026");
});

test("the day it is due: named, or so many days later, but not the one for a discount", () => {
  const due = (wanted, ...lines) => take("due", wanted, "Rechnungsdatum 01.12.2026", ...lines);
  for (const line of ["Fällig am 15.12.2026", "Fälligkeit | 15.12.2026", "Zahlungsziel: 15.12.2026", "Bitte überweisen Sie den Betrag bis zum 15.12.2026.", "Wir bitten um Begleichung bis spätestens 15. Dezember 2026", "Zahlbar innerhalb von 14 Tagen", "Zahlbar binnen 14 Tagen ohne Skonto", "Zahlungsziel 14 Tage", "14 Tage netto"])
    due("2026-12-15", line);
  due("2026-12-31", "7 Tage 2 % Skonto, 30 Tage netto");
  due("2026-12-31", "Zahlbar binnen 30 Tagen ohne Abzug, binnen 8 Tagen mit 3 % Skonto");
  due("", "Bei Zahlung bis 08.12.2026 gewähren wir 3 % Skonto");
  due("", "Zahlung dankend erhalten am 01.12.2026");
  due("", "Zahlbar sofort netto Kassa");
  due("", "Zahlungserinnerung", "Musterdorf, am 20.12.2026");
  // The day for the discount is none, wherever the discount is said: behind it, before it, or in the next line.
  for (const lines of [["Zahlbar bis 08.12.2026 mit 3 % Skonto"], ["Zahlbar bis 08.12.2026 abzgl. 3 %"], ["3 % Skonto bei Zahlung bis 08.12.2026"], ["Mit 3 % Skonto zahlbar bis 08.12.2026"], ["Zahlbar bis 08.12.2026", "mit 3 % Skonto"],
    ["Mit 3 % Skonto", "zahlbar bis 08.12.2026"], ["Zahlungsziel | 08.12.2026 | 3 % Skonto"], ["Zahlungsziel 08.12.2026: 3 % Skonto"], ["Fällig bis 08.12.2026 bereits bezahlt"], ["Zahlbar bis 22.12.2026 3 % Skonto bei Zahlung bis 08.12.2026"]]) due("", ...lines);
  // Beside it stands the one for the whole amount.
  for (const lines of [["Zahlbar bis 08.12.2026 mit 3 % Skonto, bis 22.12.2026 netto"], ["Zahlbar bis 08.12.2026 mit 2,5 % Skonto, ohne Abzug bis 22.12.2026."], ["Fällig am 22.12.2026, bei Zahlung bis 08.12.2026 3 % Skonto"], ["Zahlungsziel: 22.12.2026, bis 08.12.2026 3 % Skonto"],
    ["Zahlbar bis 22.12.2026. 3 % Skonto bei Zahlung bis 08.12.2026."], ["Zahlbar bis 22.12.2026", "3 % Skonto bei Zahlung bis 08.12.2026"], ["Fälligkeit | Betrag", "08.12.2026 | 476,28 | 3 % Skonto", "22.12.2026 | 486,00 | netto"], ["Zahlbar bis 22.12.2026 ohne Abzug von Skonto"],
    ["Fälligkeit | 22.12.2026 | 20 % USt 81,00"], ["Bis 08.12.2026 3 % Skonto, zahlbar bis", "22. Dezember 2026"]]) due("2026-12-22", ...lines);
  due("2026-12-31", "8 Tage 3 % Skonto 30 Tage netto");
  // The days are counted from the invoice, also from when it arrived, but not from anything else.
  for (const line of ["Zahlbar innerhalb von 14 Tagen ab Rechnungsdatum", "Zahlbar binnen 14 Tagen nach Erhalt der Rechnung", "Innerhalb von 14 Tagen ab Erhalt ohne Abzug", "Zahlbar 14 Tage nach dem Ausstellungsdatum", "14 Tage netto ab Rechnungsdatum", "Nach Rechnungserhalt binnen 14 Tagen zahlbar"])
    due("2026-12-15", line);
  for (const line of ["Zahlbar innerhalb von 14 Tagen nach Lieferung", "Zahlbar binnen 14 Tagen nach Erhalt der Ware", "14 Tage netto ab Lieferdatum", "Nach Abnahme innerhalb von 14 Tagen zahlbar", "Zahlbar innerhalb von 14 Tagen ab 05.12.2026", "Zahlbar in 14 Tagen ab Datum der Lieferung", "Zahlbar binnen 14 Tagen seit Übergabe", "14 Tage netto nach Monatsende", "Ab Lieferung 14 Tage netto", "Zahlbar ab Lieferung binnen 14 Tagen netto"])
    due("", line);
  // What was delivered until a day is not due then.
  due("", "Leistungszeitraum 01.12. bis 20.12.2026", "netto EUR 405,00");
  due("", "Lieferung bis 20.12.2026 netto EUR 405,00");
  take("due", "", "Leistungszeitraum 01.12. bis 20.12.2026 netto");
  take("due", "2026-12-22", "Rechnungsbetrag 486,00 ohne Abzug bis 22.12.2026");
  // Two of them, and one before the invoice itself.
  due("", "Fällig am 15.12.2026", "Zahlbar bis 20.12.2026");
  due("", "Fällig am 15.11.2026");
  take("due", "", "Zahlbar innerhalb von 14 Tagen");
});

test("the invoice's number, whole or not at all", () => {
  for (const [line, number] of [["Rechnungsnummer: 2026/0815", "2026/0815"], ["Rechnung Nr. R-100234 vom 1.10.2026", "R-100234"], ["Re.-Nr. | RE_77.4", "RE_77.4"], ["Beleg-Nr.: 4711.", "4711"], ["Honorarnote 17-26", "17-26"], ["Invoice No. INV-2026-9", "INV-2026-9"], ["Rechnungsnummer 4711 28.12.2026", "4711"]])
    take("number", number, "Kundennummer 33001", line, "UID-Nr. ATU12345678");
  take("number", "2026-17", "Rechnungsnr. | Kundennr.", "2026-17 | 33001");
  // One with a blank or a second part, a year, a day, and several invoices.
  for (const line of ["Rechnungsnummer: 2026 0412", "Rechnung Nr. 4711 / 26", "Rechnung 2026", "Rechnung 28.12.2026", "Rechnung 1. Quartal", "Kunden-/Rechnungsnr. 33001/4711", "Rechnungsnummer bitte angeben"]) take("number", "", line);
  take("number", "", "Rechnungsnummer 11", "Rechnungsnummer 12");
});

test("the amount to pay, with the tax and without a discount", () => {
  for (const line of ["Rechnungsbetrag 486,00", "Gesamtbetrag inkl. USt. € 486,00", "Total: EUR 486,00", "Zu zahlen | 486,00 EUR", "Gesamt | 405,00 | 81,00 | 486,00", "Gesamt EUR 405,00 EUR 81,00 EUR 486,00", "Gesamt EUR 486,00 inkl. 20 % MwSt.", "Gesamt 486,00 inkl. 81,00 USt", "Netto 405,00 · 20 % USt 81,00 · Gesamt 486,00", "Bruttosumme 486,00 (inkl. 81,00 USt)"])
    take("cents", 48600, "Nettobetrag 405,00", "20 % USt 81,00", line, "Bei Zahlung binnen 7 Tagen 2 % Skonto: 476,28");
  take("cents", 1234567, "Endsumme 12.345,67");
  for (const line of ["Zu zahlen 0,00", "Zu zahlen inkl. USt 0,00"]) take("cents", 0, "Rechnungsbetrag 486,00", "Dankend erhalten 486,00", line);
  take("cents", 40000, "Gesamtbetrag 500,00", "abzüglich Anzahlung 100,00", "Offener Betrag 400,00");
  take("cents", 48600, "Gesamtpreis 405,00 inkl. Versand", "USt 81,00", "Rechnungsbetrag 486,00");
  // A sum that is not the largest amount has to add up.
  take("cents", 0, "Gesamtpreis 405,00 inkl. Versand", "Umsatzsteuer | 81,00 | 486,00");
  take("cents", 0, "Kaution 900,00", "Gesamtbetrag 486,00");
  take("cents", 0, "Gesamtbetrag 486,00", "Gesamtbetrag 500,00");
  // Of two totals it is the one that explains the other: here by what was taken off in between.
  const parts = ["Netto 416,67", "Umsatzsteuer 83,33"];
  for (const [first, last] of [["Gesamtbetrag 500,00", "Rechnungsbetrag 486,00"], ["Summe 500,00", "Gesamt 486,00"]]) {
    take("cents", 48600, ...parts, first, "Nachlass 14,00", last);
    for (const lines of [[first, last], [first, "Nachlass", last], [first, "Nachlass 15,00", last], [first + " Nachlass 14,00 " + last]]) take("cents", 0, ...parts, ...lines);
  }
  for (const last of ["Rechnungsbetrag", "Zu zahlen", "Offener Betrag"]) take("cents", 8600, "Netto 405,00", "USt 81,00", "Gesamtbetrag 486,00", "abzüglich Anzahlung 400,00", last + " 86,00");
  take("cents", 0, "Netto 405,00", "USt 81,00", "Gesamtbetrag 486,00", "Nachlass in Höhe der Steuer", "Rechnungsbetrag 405,00");
  // That one of them may add up by chance proves nothing, in whichever order they stand.
  for (const names of [["Gesamtbetrag", "Rechnungsbetrag"], ["Rechnungsbetrag", "Gesamtbetrag"], ["Gesamtbetrag", "Zu zahlen"], ["Zu zahlen", "Gesamtbetrag"], ["Brutto", "Rechnungsbetrag"], ["Rechnungsbetrag", "Summe"]])
    for (const [one, two] of [["540,00", "486,00"], ["486,00", "540,00"], ["405,00", "486,00"]])
      for (const goods of [["Position 405,00", "Position 81,00"], ["Position 450,00", "Position 90,00"], ["Position 486,00"], []])
        if (one !== "405,00" || /zahlen/.test(names[0])) take("cents", 0, ...goods, `${names[0]} ${one}`, `${names[1]} ${two}`);
  // A larger amount has a word of its own beside a total that adds up or is what is to be paid. Without one, or beside a mere name, nothing is said for sure.
  for (const lines of [["Netto 405,00", "USt 81,00", "Rechnungsbetrag 486,00"], ["Zu zahlen 486,00"]])
    for (const [more, cents] of [["Listenpreis 500,00", 48600], ["Offener Saldo 1.200,00", 48600], ["500,00", 0], ["Brutto 500,00", 0]]) for (const all of [[more, ...lines], [...lines, more]]) take("cents", cents, ...all);
  take("cents", 0, "Listenpreis 500,00", "Rechnungsbetrag 486,00");
  // What the table's column says comes before the total.
  take("cents", 48600, "Schlauch | Total", "2 Stück | 120,00", "Netto 405,00", "USt 81,00", "Total | 486,00");
  take("cents", 48600, "Rechnungsbetrag 486,00 brutto", "Teilrechnung 100,00");
  // What follows an amount is said of it, and so is the tax after that. A larger one has a caption of its own.
  for (const line of ["Rechnungsbetrag 486,00 brutto (inkl. 81,00 USt)", "Rechnungsbetrag 486,00 brutto inkl. 81,00 USt", "Rechnungsbetrag € 486,00 brutto inkl. 20 % USt 81,00", "Rechnungsbetrag | 486,00 EUR | brutto, darin 81,00 USt"])
    for (const lines of [[line], ["Netto 405,00", "USt 81,00", line]]) take("cents", 48600, ...lines);
  for (const line of ["Netto 405,00 USt 81,00 brutto 486,00", "Netto 405,00 brutto inkl. USt 486,00"]) take("cents", 48600, line);
  take("cents", 0, "Rechnungsbetrag 486,00 brutto 500,00");
  // Each usual rate gives the tax of its total. What two rates make up together could as well be a part payment: left to the person.
  for (const tax of ["23,14", "31,79", "44,18", "55,91", "77,60", "81,00"]) take("cents", 48600, "Gesamtbetrag 486,00 brutto inkl. USt " + tax);
  take("cents", 0, "Gesamtbetrag 230,00 brutto inkl. USt 30,00");
  // A tax that is added makes the amount before it the net one, whatever that is called, and so do prices without it.
  for (const caption of ["Gesamtbetrag", "Rechnungsbetrag", "Summe", "Zu zahlen"]) {
    for (const rate of [7, 10, 13, 19, 20]) for (const line of [`zzgl. ${rate} % USt ${rate},00`, `USt ${rate} % | ${rate},00`, `+ ${rate} % MwSt. von 100,00 | ${rate},00`])
      for (const whole of [[], [`Ihr Betrag 1${rate < 10 ? 0 : ""}${rate},00`], [`Samt Steuer 1${rate < 10 ? 0 : ""}${rate},00`]]) take("cents", 0, `${caption} 100,00`, line, ...whole);
    for (const lines of [["Alle Preise exkl. USt", caption + " 100,00"], [caption + " 100,00", "zzgl. 20 % USt"]]) take("cents", 0, ...lines);
    take("cents", 48600, "Preise exkl. USt", "Netto 405,00", "USt 81,00", caption + " 486,00");
  }
  for (const line of ["Rechnungsbetrag 486,00 € brutto | 405,00 € netto | 81,00 € USt", "Listenpreis | 500,00 | Bruttobetrag: | € 486,00", "Listenpreis 500,00 Bruttobetrag 486,00 inkl. 20 % USt"])
    take("cents", 48600, "Netto 405,00", "USt 81,00", line);
  // A mere "brutto" beside a word of its own may be the price of that.
  for (const line of ["Listenpreis 500,00 | Brutto 486,00", "Listenpreis 500,00 Summe brutto 486,00"]) take("cents", 0, "Netto 405,00", "USt 81,00", line);
  // Too much to be the tax of the amount before it: another total, so that neither is said for sure.
  for (const line of ["Gesamtbetrag 540,00 brutto 486,00", "Gesamtbetrag 540,00 | Brutto inkl. USt 486,00", "Gesamtbetrag 540,00 Brutto 486,00 Netto 405,00", "Gesamtbetrag 540,00 | Brutto: € 486,00 | Netto: € 405,00", "Gesamtbetrag 540,00 Brutto 486,00 Netto EUR 405,00 USt 20 %",
    "Gesamtbetrag 540,00 | Brutto 486,00 | Nettobetrag 405,00", "Gesamtbetrag 540,00 | Brutto inkl. USt 100,00", "Gesamtbetrag 5.400,00 Brutto inkl. 20 % USt 486,00", "Gesamtbetrag 486,00 | Brutto 243,00", "Gesamtbetrag 5.400,00 Brutto 486,00 USt 81,00", "Gesamtbetrag 5.400,00 | Brutto 486,00 (81,00 € USt)", "Gesamtbetrag 540,00 | Brutto 486,00 | 405,00 netto", "Gesamtbetrag 540,00 | Brutto 486,00 | Netto 405,00 | USt 81,00"]) take("cents", 0, line);
  for (const line of ["Gesamtbetrag 486,00 brutto 405,00 netto", "Gesamtbetrag 486,00 brutto | EUR 405,00 netto | EUR 81,00 USt",
    "Rechnungsbetrag 486,00 | 81,00 USt", "Rechnungsbetrag € 486,00 (81,00 € USt)", "Rechnungsbetrag 486,00 | 405,00 netto | 81,00 USt", "Rechnungsbetrag 486,00 netto Kassa",
    "Rechnungsbetrag 486,00 | 405,00 | 81,00", "Rechnungsbetrag 486,00 | 405,00 | 81,00 USt", "Brutto 486,00 | 81,00 | 405,00 netto"]) take("cents", 48600, line);
  // The rate may stand behind the tax or before it, for an amount to pay as for a total, and be that of another country.
  for (const caption of ["Rechnungsbetrag", "Zu zahlen", "Zahlbetrag:"]) {
    for (const line of ["486,00 | 81,00 USt 20 %", "486,00 | 81,00 20 % USt", "486,00 (81,00 USt 20,00 %)", "486,00 | 405,00 | 81,00 USt 20 %", "486,00 | 405,00 netto | 81,00 20 % MwSt."]) take("cents", 48600, caption + " " + line);
    for (const line of ["121,00 | 100,00 netto | 21,00 USt", "121,00 | 100,00 | 21,00 USt 21 %", "121,00 | 21,00 USt"]) take("cents", 12100, caption + " " + line);
    // A row that adds up says so itself, whatever the prices of another line happen to make up: the net amount, or the tax of another country.
    for (const line of ["486,00 | 405,00 | 81,00 USt", "486,00 | 405,00 netto", "405,00 | 81,00 | 486,00", "486,00 | 405,00 | 81,00"]) take("cents", 48600, "Position 337,50 | 67,50", caption + " " + line);
    for (const [position, tax, whole] of [["17,50 | 3,50", "21,00", 12100], ["22,50 | 4,50", "27,00", 12700], ["17,50 | 3,50 | 21,00", "21,00", 12100], ["16,67 | 3,33", "20,00", 12000]]) {
      const all = String(whole / 100) + ",00";
      for (const line of [`100,00 | ${tax} | ${all}`, `${all} | 100,00 | ${tax}`, `${all} | ${tax} | 100,00`]) take("cents", whole, "Position " + position, caption + " " + line);
      // Without the net amount it stays open, and so it does where the tax stands below as a sum of its own.
      for (const lines of [[`${all} | ${tax}`], [all, "Gesamtsumme USt " + tax], [all, "Total USt | " + tax]]) {
        const { cents } = read("Position " + position, caption + " " + lines[0], ...lines.slice(1));
        assert.ok([0, whole].includes(cents), [position, caption, ...lines, cents].join(" / "));
      }
    }
    // Two amounts that nothing tells apart, and one that is too much to be the tax of the other.
    for (const lines of [["486,00 | 81,00"], ["540,00 | 486,00 USt"], ["486,00 | 405,00", "Position 337,50 | 67,50"]]) take("cents", 0, caption + " " + lines[0], ...lines.slice(1));
  }
  // Unclear, below zero, in another currency or another way of writing.
  for (const line of ["Rechnungsbetrag 1 250,00", "Rechnungsbetrag -50,00", "Rechnungsbetrag 50,00-", "Total CHF 120,00", "Total EUR 1,234.50", "Summe netto 405,00", "Zwischensumme 100,00"]) take("cents", 0, line);
  // The account may be one in euros all the same, and beside the other currency the amount in euros may stand.
  for (const lines of [["Total CHF 120,00"], ["Zu zahlen | 120,00 CHF"], ["Total $ 1.120,00"], ["Total CHF", "120,00"], ["Total SEK 1.200,00"], ["Gesamtbetrag 1.200,00 DKK"], ["Zu zahlen | 1.200,00 Kč"]]) take("cents", 0, ...lines, "Konto in EUR");
  for (const lines of [["Total CHF 113,00", "Total EUR 120,00"], ["Gesamtbetrag 120,00 EUR (130,00 USD)"], ["Total £ 99,00 | € 120,00"], ["Total NOK 1.360,00 | EUR 120,00"]]) take("cents", 12000, ...lines);
  // That other currency may stand anywhere: in the next cell, behind the name, on top of the column, somewhere on the invoice. The line of a
  // total says then that it is in euros, or the field stays empty.
  for (const total of [["Rechnungsbetrag | 100,00 | USD"], ["Rechnungsbetrag (USD) | 100,00"], ["Rechnungsbetrag (USD) 100,00"], ["Rechnungsbetrag", "100,00 | USD"], ["Position | Betrag USD", "Rechnungsbetrag | 100,00"], ["Alle Beträge in USD", "Rechnungsbetrag 100,00"],
    ["Rechnungsbetrag | 100,00", "Währung: USD"], ["Rechnungsbetrag | 100,00 | USD | 90,00 | EUR"], ["Rechnungsbetrag | 100,00 (USD)"], ["Europastraße 5, Wien", "Rechnungsbetrag Europa | 100,00", "Währung: USD"]])
    for (const said of [[], ["Entspricht | 90,00 | EUR"], ["Gegenwert EUR 90,00"], ["Konto in EUR"], ["Kurs 1 EUR = 1,11 USD"]]) for (const lines of [[...total, ...said], [...said, ...total]]) take("cents", 0, ...lines);
  for (const lines of [["Gesamtbetrag EUR 120,00 | CHF 113,00"], ["Gesamtbetrag | € 120,00 | CHF 113,00"], ["Gesamtbetrag | EUR | 120,00 | USD | 130,00"], ["Gesamtbetrag EUR", "120,00", "USD 130,00"], ["CAD-Zeichnung | 120,00", "Gesamtbetrag | 120,00 €"]]) take("cents", 12000, ...lines);
  // However the euro is written, the same counts: what is the total, what only a part of it, and what is below zero.
  for (const euro of ["€", "EUR", "Euro", "EUROS"]) {
    const said = (cents, ...lines) => take("cents", cents, ...lines.map((line) => line.replaceAll("¤", euro)));
    for (const lines of [["Gesamtbetrag 120,00 ¤ brutto"], ["Gesamtbetrag in ¤", "120,00"], ["Gesamtbetrag (¤) | 120,00 | CHF 113,00"], ["Gesamtbetrag", "¤ 120,00", "USD 130,00"], ["Gesamtsumme 140,00 ¤", "- ¤ 20,00", "Gesamtbetrag 120,00 ¤"]]) said(12000, ...lines);
    for (const line of ["Gesamtbetrag 120,00 ¤ netto", "Gesamtbetrag | 120,00 ¤ exkl. USt", "Gesamtbetrag 120,00 ¤ zzgl. USt", "Gesamtbetrag - ¤ 120,00"]) said(0, line);
  }
});

test("the total of an invoice as it usually ends", () => {
  const ends = [
    ["Zwischensumme | 405,00", "zzgl. 20 % USt | 81,00", "Gesamtbetrag | 486,00"], ["Nettobetrag EUR | 405,00", "+ 20% MwSt EUR | 81,00", "Rechnungsbetrag EUR | 486,00"],
    ["Summe netto | 405,00 €", "MwSt. 20% | 81,00 €", "Summe brutto | 486,00 €"], ["Summe | 405,00", "USt | 81,00", "Gesamt | 486,00"], ["Gesamt netto 405,00 €", "Gesamt USt 81,00 €", "Gesamt brutto 486,00 €"],
    ["Zwischensumme (netto) | 405,00", "MwSt. (20%) | 81,00", "Gesamt (brutto) | 486,00"], ["Netto: 405,00 | USt: 81,00 | Brutto: 486,00"], ["Nettobetrag | USt-Satz | USt-Betrag | Bruttobetrag", "405,00 | 20 % | 81,00 | 486,00"],
    ["Gesamt: 486,00 EUR (inkl. 20% MwSt. 81,00 EUR)"], ["Gesamtbetrag in EUR: 486,00"], ["Gesamtbetrag (brutto) | 486,00 €"], ["Rechnungsbetrag", "486,00 EUR", "Bitte überweisen Sie auf AT61 1904 3002 3457 3201"],
    ["Gesamtsumme 486,00", "Gemäß § 6 Abs. 1 Z 27 UStG umsatzsteuerfrei"], ["Endbetrag inkl. 20% USt: | € 486,00", "Der Betrag ist sofort fällig."], ["Summe Ihrer Rechnung (inkl. USt) | 486,00"],
    // Paid already, or with a discount for who pays early.
    ["Gesamtbetrag | 486,00", "Zahlungsart: Kreditkarte | 486,00"], ["Rechnungssumme | 486,00", "Bezahlt mit Bankomat | 486,00", "Offen | 0,00"], ["Gesamtpreis inkl. USt: | 486,00", "Betrag dankend erhalten!"],
    ["Rechnungsbetrag 486,00", "abzüglich 3% Skonto 14,58", "Zahlbetrag bei Skonto 471,42"], ["Rechnungsendbetrag 486,00", "Zahlungsbetrag abzgl. Skonto 476,28"],
    // With its articles, shipping and a list price.
    ["Artikel | Menge | Einzelpreis | Gesamt", "Schlauch | 2 | 202,50 | 405,00", " | | Netto | 405,00", " | | USt 20% | 81,00", " | | Gesamt | 486,00"],
    ["Warenwert brutto | 480,00", "Versandkosten | 6,00", "Gesamtsumme | 486,00", "enthaltene MwSt. 20 % | 81,00"], ["Zwischensumme | 486,00", "Versand | 0,00", "Gesamt | 486,00", "inkl. 20% MwSt. | 81,00"],
    ["Summe Positionen 450,00", "- 10 % Rabatt 45,00", "Summe netto 405,00", "20 % USt. 81,00", "Gesamt 486,00"], ["Summe | 505,00", "abzüglich Rabatt | 100,00", "Nettobetrag | 405,00", "USt | 81,00", "Rechnungsbetrag | 486,00"],
    // What is left after a payment on account.
    ["Netto | 1.155,00", "20 % USt | 231,00", "Gesamtbetrag | 1.386,00", "abzüglich 1. Teilrechnung | -900,00", "Zahlbetrag | 486,00"], ["Rechnungsbetrag | 1.386,00", "Anzahlung vom 01.12. | 900,00", "Offener Betrag | 486,00"],
    // Two rates of the tax.
    ["Summe | 435,45", "USt 10 % | 36,55", "USt 20 % | 14,00", "Gesamt | 486,00"], ["Nettobetrag | 435,45", "USt 10 % von 365,45 | 36,55", "USt 20 % von 70,00 | 14,00", "Gesamtbetrag | 486,00"],
    ["MwSt | Netto | Steuer | Brutto", "A 10% | 365,45 | 36,55 | 402,00", "B 20% | 70,00 | 14,00 | 84,00", "Gesamt | 435,45 | 50,55 | 486,00", "Zu zahlender Betrag | EUR 486,00"],
  ];
  for (const lines of ends) take("cents", 48600, ...lines);
  for (const name of ["Zu zahlender Betrag", "Zu bezahlender Betrag", "Zu überweisender Betrag", "Zu zahlen"]) for (const lines of [[name + " | 486,00"], [name, "486,00"]]) take("cents", 48600, ...lines);
});

test("a line drawn between two captions parts them, as an empty space does", () => {
  const total = (...items) => sure(invoiceText(wordsOn(1, { view, items }), now)).cents;
  const row = (y, ...cells) => cells.map(([str, x]) => item(str, x, y));
  // The captions are one piece of text, and may stand closer together than the amounts.
  assert.equal(total(...row(60, ["Netto | USt | Brutto", 40]), ...row(74, ["405,00", 40], ["81,00", 79], ["486,00", 113])), 48600);
  assert.equal(total(...row(60, ["Netto | USt | Brutto", 40]), ...row(74, ["405,00", 40], ["81,00", 190], ["486,00", 340])), 0);
  assert.equal(total(...row(60, ["Netto | Brutto", 40]), ...row(74, ["405,00", 40], ["486,00", 190])), 0);
  assert.equal(total(...row(60, ["Rechnungsbetrag |486,00|", 40])), 48600);
  assert.equal(total(...row(60, ["|", 40]), ...row(74, ["Rechnungsbetrag 486,00", 40])), 48600);
});

test("the prices of articles are no total, and no part of a sum is one", () => {
  const table = ["Artikel | Netto | USt | Brutto", "Schlauch | 17,50 | 3,50 | 21,00"], one = ["Schlauch | 17,50 | 3,50 USt | brutto 21,00", "Versand | 6,00"];
  // Shipping is in the total alone. The price of the one article adds up all the same, below a heading or named itself.
  for (const lines of [[...one, "Ihr Betrag 27,00"], [...table, "Versand 6,00", "Netto 22,50", "USt 4,50", "Ihr Betrag 27,00"]]) take("cents", 0, ...lines);
  for (const lines of [["Rechnungsbetrag 27,00", ...one], ["Rechnungsbetrag 27,00", ...table, "Versand 6,00"], [...one, "Netto 22,50", "USt 4,50", "Rechnungsbetrag 27,00"], [...table, "Versand | 5,00 | 1,00 | 6,00", "Rechnungsbetrag 27,00"], [...table, "Versand | 5,00 | 1,00 | 6,00", "Summe | 22,50 | 4,50 | 27,00"]]) take("cents", 2700, ...lines);
  // So it does with a tax in a line of its own, where the total stands above it or below, named or not.
  const own = ["Schlauch 17,50 netto", "USt 3,50", "Brutto 21,00", "Versand 6,00"];
  for (const all of ["Brutto 27,00", "Brutto | 27,00", "Summe 27,00", "Ihr Betrag 27,00"]) for (const lines of [[all, ...own], [...own, all], ["Versand 6,00", all, ...own.slice(0, 3)]]) take("cents", 0, ...lines);
  for (const [caption, cents] of [["Brutto", 0], ["Rechnungsbetrag", 48600]]) take("cents", cents, "Listenpreis 500,00", "Netto 405,00", "USt 81,00", caption + " 486,00", "Skonto 3 % 14,58");
  take("cents", 48600, "Schlauch 405,00", "Netto 405,00", "USt 81,00", "Brutto 486,00", "Skonto 3 % 14,58");
  // Without any total the price of one article is none either. At the end, above its parts, or where it adds up, it is.
  for (const lines of [["Schlauch brutto 21,00", "Versand 6,00"], ["Versand 6,00", "Schlauch brutto 21,00", "Zustellung | 3,00"], ["Schlauch brutto 6,00", "Strahlrohr brutto 6,00"]]) take("cents", 0, ...lines);
  for (const lines of [["Schlauch 300,00", "Helm 186,00", "Brutto 486,00"], ["Brutto 486,00", "inkl. 20 % USt 81,00"], ["Brutto 486,00", "netto 405,00", "mit 3 % Skonto 471,42"]]) take("cents", 48600, ...lines);
  take("cents", 0, "Netto 405,00", "USt 81,00", "Brutto 486,00", "Pfand 3,00");
  // What stays open names each of them, and a 0 for none.
  assert.deepEqual(invoiceText(words(["Brutto 27,00", ...own]), now).totals, [2700, 2100, 0]);
  // A table of one row sums the invoice up.
  take("cents", 48600, "Netto | USt | Rechnungsbetrag", "405,00 | 81,00 | 486,00");
  // Below a heading stands the total before or after its parts, or a price after the other, each with its own.
  for (const tax of ["USt 81,00", "MwSt. 20 % 81,00", "81,00 € USt", "zzgl. USt | 81,00", "USt | 81,00"])
    for (const column of [["486,00", tax], ["486,00", "Netto 405,00", tax], ["Netto 405,00", tax, "486,00"], ["405,00 netto", "486,00", tax]])
      for (const caption of ["Rechnungsbetrag", "Brutto", "Zu zahlen"]) take("cents", 48600, caption, ...column);
  take("cents", 48600, "Rechnungsbetrag", "486,00", "inkl. USt 81,00");
  take("cents", 48600, "Rechnungsbetrag", "inkl. USt 486,00");
  // Without a discount the amount is the whole one, with it or without the tax it is not.
  for (const terms of ["ohne Abzug", "ohne jeden Abzug", "ohne Skonto", "ohne Skontoabzug", "rein netto", "netto Kassa"])
    for (const lines of [["Zu zahlen", terms + " 486,00"], ["Zu zahlen " + terms + " 486,00"], ["Rechnungsbetrag " + terms + ": | 486,00", "mit 3 % Skonto 471,42"]]) take("cents", 48600, ...lines);
  for (const part of ["abzüglich Skonto", "ohne USt", "ohne MwSt.", "netto"])
    for (const lines of [["Zu zahlen", part + " 405,00"], ["Rechnungsbetrag " + part + " 405,00"]]) take("cents", 0, ...lines);
  for (const tax of ["", "USt 56,25", "inkl. USt 56,25", "inkl. USt | 56,25", "netto 281,25"])
    for (const caption of ["Brutto", "Summe EUR", "Zu zahlen"]) take("cents", 0, caption, ...["337,50", tax, "148,50", tax].filter(Boolean));
  // A column of taxes or net amounts holds no total, whatever stands on top of it.
  for (const part of ["USt", "netto"]) take("cents", 48600, "Artikel | Preis | Summe EUR", "Schlauch | 17,50 | 3,50 " + part, "Helm | 387,50 | 77,50 " + part, "Rechnungsbetrag 486,00");
  // The net amount and the tax are parts of what follows them, and a sum of the tax names no total.
  for (const caption of ["Zu zahlen", "Rechnungsbetrag", "Gesamtbetrag:"])
    for (const line of ["405,00 netto | 81,00 USt | 486,00", "405,00 € netto + 81,00 € USt = 486,00 €", "81,00 USt | 405,00 | 486,00"]) take("cents", 48600, caption + " " + line);
  for (const line of ["Gesamtsumme USt 81,00", "Gesamtsumme der Umsatzsteuer: 81,00", "Total 20 % MwSt. | 81,00", "Gesamte USt 81,00"]) take("cents", 48600, line, "Rechnungsbetrag 486,00", line);
  for (const line of ["Gesamtsumme inkl. 20 % USt 486,00", "Gesamtbetrag (inkl. USt 20 %) 486,00", "Gesamtbetrag USt-frei 486,00"]) take("cents", 48600, line);
  take("cents", 0, "Zu zahlen 95,24 | 20 % Anteil 4,76 | Gesamtpreis 100,00");
});
test("a part keeps its amount, in whichever line that stands, and of two sums that add up neither counts", () => {
  const ways = (caption, cents) => [[`${caption} ${cents}`], [`${caption}: | ${cents}`], [caption, cents], [`${caption}:`, `EUR ${cents}`]];
  for (const heading of ["Zu zahlen", "Rechnungsbetrag", "Brutto"])
    for (const caption of ["USt", "+ 20 % MwSt.", "zuzüglich USt", "darin enthaltene USt"])
      for (const tax of ways(caption, "81,00")) for (const net of ways("Netto", "405,00")) {
        for (const parts of [[...net, ...tax], [...tax, ...net], net, tax]) take("cents", 0, heading, ...parts);
        take("cents", 48600, heading, ...net, ...tax, "486,00");
      }
  // The heading may stand above the column of the amounts, or on top of a whole table of parts.
  for (const lines of [[" | Zahlbetrag", "USt: | 81,00"], ["Zu zahlen", "Netto | Satz | USt", "5,00 | 20 % | 1,00", "75,00 | 20 % | 15,00"]]) take("cents", 0, ...lines);
  take("cents", 48600, "Zu zahlen", "486,00 netto Kassa");
  take("cents", 10000, "Zu zahlen 100,00 USt-frei");
  take("cents", 0, "Zu zahlen 100,00 USt-frei | 120,00 | 20,00");
  // One larger amount that is the net one and its tax is meant, two of them leave it open.
  take("cents", 12000, "Zu zahlen 100,00 netto | 120,00 | 20,00");
  take("cents", 0, "Zu zahlen 100,00 netto | 120,00 | 20,00 | 125,00 | 25,00");
  // What an amount says of itself counts before what stands on its left.
  take("cents", 12000, " | Zu zahlen", "USt 20 % | 120,00 inkl. 20 % USt");
  take("cents", 0, " | Zu zahlen", "USt 20 % | 20,00");
  // The cell's own word counts before what stands on its left.
  take("cents", 48600, " | Zu zahlen", "Artikel | USt 81,00", " | 486,00");
  // On top of several articles' prices it names none of them, whatever stands behind these.
  take("cents", 0, "Artikel | Netto | USt | Brutto", "Schlauch | 5,00 | 1,00 USt | 6,00 brutto", "Strahlrohr | 5,00 | 1,00 USt | 6,00 brutto");
  // A name behind an amount is not that of the next one.
  for (const line of ["81,00 USt | 486,00", "405,00 netto | 486,00"]) take("cents", 0, "Zu zahlen | " + line);
  // Of a column without names nothing is taken, be its amounts in order or not. Those named as parts are none of it.
  for (const caption of ["Zu zahlen", "Rechnungsbetrag", "Gesamtbetrag:", "Brutto"]) {
    for (const column of [["100,00", "120,00"], ["120,00", "100,00"], ["100,00", "120,00", "140,00"], ["140,00", "100,00", "120,00"], ["100,00", "120,00", "140,00", "20,00"], ["Netto 100,00", "120,00", "140,00"], ["120,00", "USt 20,00", "140,00"]]) take("cents", 0, caption, ...column);
    for (const column of [["120,00"], ["Netto 100,00", "USt 20,00", "120,00"], ["120,00", "Netto 100,00", "USt 20,00"], ["120,00", "Rechnungsbetrag 120,00"]]) take("cents", 12000, caption, ...column);
  }
  // A table of two rates sums up below.
  take("cents", 17000, "Netto | Satz | USt | Brutto", "100,00 | 20 % | 20,00 | 120,00", "45,45 | 10 % | 4,55 | 50,00", "Gesamtbetrag | | | 170,00");
  const sums = [["200,00", "40,00", "Gesamtbetrag 240,00"], ["100,00", "20,00", "Rechnungsbetrag 120,00"]];
  for (const first of sums) for (const last of sums) for (const one of [0, 1, 2]) for (const two of [0, 1, 2]) {
    if (first === last) continue;
    const [a, b] = [[first, one], [last, two]].map(([[net, tax, all], way]) => [...[[`Netto ${net} USt ${tax}`], [`Netto ${net}`, `USt ${tax}`], ["Netto", net, "USt", tax]][way], all]);
    take("cents", 0, ...a, ...b);
  }
  // What a discount was taken from adds up to nothing. Terms without one take nothing away.
  for (const less of ["Rabatt", "abzüglich", "abzgl. Gutschrift"]) take("cents", 50000, "Gesamtbetrag 600,00", less + " 100,00", "Netto 416,67", "USt 83,33", "Rechnungsbetrag 500,00");
  // Nor is it the net amount to the one left over, were that a fifth of it.
  take("cents", 10000, "Gesamtbetrag 600,00", "Rabatt 500,00", "Netto 83,33", "USt 16,67", "Rechnungsbetrag 100,00");
  take("cents", 0, "Rechnungsbetrag 120,00", "Netto 100,00", "20,00 ohne Skonto", "Netto 200,00", "USt 40,00", "Gesamtbetrag 240,00");
});

test("what is taken off is an amount too, a name behind an amount is that one's, and a page ends with itself", () => {
  // It does not lend its word to the amount that is left below it.
  take("cents", 9000, "Zu zahlen", "Rabatt | -10,00", "90,00");
  // Below a total it leaves one that nobody names.
  take("cents", 0, "Gesamtbetrag", "600,00", "-100,00", "500,00");
  // The tax of the smaller one of them says nothing of which it is.
  take("cents", 0, "Rechnungsbetrag 486,00 | 81,00 USt | 567,00", "Netto 405,00");
  // A larger total further on says that the amount below the heading may be the net one, unless it is no tax that lies between them.
  for (const whole of [["Bruttobetrag 120,00"], ["Brutto: | 120,00"], ["120,00 brutto (20 % USt)"], ["inklusive Umsatzsteuer 120,00"], ["USt 20,00", "Gesamtbetrag inkl. 20 % USt 120,00"]])
    for (const first of [["Zu zahlen", "100,00"], ["Zu zahlen 100,00"]]) take("cents", 0, ...first, ...whole);
  take("cents", 10000, "Zu zahlen 100,00", "Rechnungsbetrag 180,00", "Anzahlung 80,00");
  take("cents", 10000, "Brutto 120,00", "Gutschrift -20,00", "Zu zahlen 100,00");
  // Below a part, the tax in it is none of the totals.
  for (const net of ["Netto 100,00", "Nettobetrag | 100,00"]) for (const whole of ["Bruttobetrag 120,00", "Brutto: | 120,00"]) take("cents", 12000, "Zu zahlen", net, "inkl. 20 % USt 20,00", whole);
  for (const tax of ["inkl. 20 % USt 20,00", "20,00 USt", "20,00 (20 % USt)"]) take("cents", 12000, "Zu zahlen", "120,00", tax);
  // A caption is that of an amount without words of its own, right below it on the same page.
  const totals = (...pages) => invoiceText(words(...pages), now).totals, articles = ["Artikel | Brutto", "Schlauch | 120,00", "USt"], more = ["Position 20,00", "Position 100,00"];
  assert.notDeepEqual(totals(articles, more), [12000]);
  for (const over of ["USt", " | USt"]) assert.notDeepEqual(totals([...articles.slice(0, 2), over, ...more]), [12000], over);
  assert.deepEqual(totals(["Artikel | Netto", "Schlauch | 100,00", "Netto 100,00"], ["USt 20,00", "Rechnungsbetrag 120,00"]), [12000]);
  // The company's number at the tax office names no tax, and a discount stays one where its amount stands below it.
  for (const number of ["USt-IdNr: ATU12345678", "USt.-Id.-Nr. ATU12345678", "Steuer-Nr. 12 345/6789", "MWST Nr. 123"])
    assert.notDeepEqual(totals([...articles.slice(0, 2), number, ...more]), [12000], number);
  for (const less of [["Rabatt 100,00"], ["Rabatt", "100,00"]])
    take("cents", 50000, "Gesamtbetrag 600,00", ...less, "Netto 416,67", "USt 83,33", "Rechnungsbetrag 500,00");
});

test("a discount, a payment or a tax explains one other amount, and no more", () => {
  const off = ["Summe Positionen | 500,00", "abzgl. 20 % Rabatt | 100,00", "Gesamtbetrag | 400,00"];
  // Off prices without the tax, which comes to what is left, whatever the last amount is called.
  for (const [taxes, all] of [[["USt 20 % | 80,00"], "480,00"], [["MwSt. 10 % | 40,00"], "440,00"], [["USt 10 % | 10,00", "USt 20 % | 60,00"], "470,00"]])
    for (const last of ["Betrag inkl. USt | ", "Rechnungsendpreis | ", "Insgesamt | ", "Preis samt Steuer | ", " | "]) take("cents", 0, ...off, ...taxes, last + all);
  take("cents", 0, ...off, "USt 20 % | 80,00");
  for (const last of ["Endpreis | 410,00", "Insgesamt | 410,00", "Summe | 410,00"]) take("cents", 0, ...off, "Versand | 10,00", last);
  // The tax in what is left says that it is the whole amount.
  for (const tax of ["darin 20 % USt | 66,67", "USt 20 % | 66,67"]) take("cents", 40000, ...off, tax);
  // What comes to it may lead back to the amount before, were it as much as the discount.
  for (const lines of [["Rabatt | 8,33", "Gesamtbetrag | 41,67", "MwSt. | 8,33", " | 50,00"], ["Rabatt | 8,33", "Gesamtbetrag | 41,67", "MwSt. 20 % | 8,33"], ["Rabatt | 10,00", "Gesamtbetrag | 40,00", "Versand | 10,00", "Endpreis | 50,00"]])
    take("cents", 0, "Schlauch | 50,00", ...lines);
  // What stands between two totals leads from one to the other, all of it, or all but the tax that is in both.
  take("cents", 5000, "Schlauch | 50,00", "Rabatt | 10,00", "Gesamtbetrag | 40,00", "Versand | 10,00", "Summe | 50,00");
  for (const lines of [["480,00", "Versand | 6,00"], ["476,00", "+ Versand inkl. 20 % USt | 6,00", "Verpackung | 4,00"], ["500,00", "Versand | 6,00", "Rabatt | 20,00"], ["480,00", "darin USt 20 % | 80,00", "Versand | 6,00"], ["400,00", "Montage | 5,00", "USt 20 % | 81,00"], ["481,00", "Mahnspesen | 5,00"]])
    for (const name of ["Gesamtbetrag", "Gesamt", "Summe"]) take("cents", 48600, name + " | " + lines[0], ...lines.slice(1), name + " | 486,00");
  for (const lines of [["Gesamtbetrag | 480,00", "Versand | 5,00"], ["Gesamtbetrag | 480,00"], ["Gesamtbetrag | 480,00", "Versand | 6,00", "Montage | 90,00"], ["Zu zahlen | 480,00", "Mahnspesen | 6,00"], ["Versand | 6,00", "Gesamtbetrag | 480,00"]]) take("cents", 0, ...lines, "Rechnungsbetrag | 486,00");
  // A total that has its tax in it is not taxed again, and what is in it adds nothing: by its own net amount and tax, by its name, by the amount of
  // the tax, or because a line says so. Another total is another invoice then, whatever its amount.
  for (const gross of [["Gesamtbetrag | 120,00", "darin netto | 100,00", "darin USt | 20,00"], ["Gesamtbetrag | 120,00", "Netto | 100,00", "USt | 20,00"], ["Netto | 100,00", "USt | 20,00", "Gesamtbetrag | 120,00"], ["Gesamtbetrag | 120,00", "USt 20 % | 20,00"], ["Gesamtbetrag 120,00 inkl. USt 20,00"]])
    for (const other of ["240,00", "220,00", "140,00", "197,00"]) take("cents", 0, ...gross, "Rechnungsbetrag | " + other);
  for (const again of [["Netto | 120,00", "USt | 24,00"], ["USt 20 % | 24,00"], ["zzgl. 20 % USt"]])
    for (const gross of [["Netto | 100,00", "USt | 20,00", "Bruttobetrag | 120,00"], ["Bruttobetrag | 120,00"], ["Gesamtbetrag | 120,00", "inkl. 20 % USt | 20,00"]]) take("cents", 0, ...gross, ...again, "Rechnungsbetrag | 144,00");
  for (const of of [["USt 10 % | 10,00", "USt 20 % | 20,00"], ["darin USt | 10,00", "darin USt | 20,00"], ["Netto 10 % | 100,00", "USt | 10,00", "Netto 20 % | 100,00", "USt | 20,00"]]) take("cents", 0, "Gesamtbetrag | 230,00", ...of, "Rechnungsbetrag | 260,00");
  // With the freight, or without what is taken off, it leads on all the same. So does a tax that only fits on top of it, whatever the line says.
  for (const [cents, more] of [[13200, "Versand | 12,00"], [10800, "abzüglich Anzahlung | 12,00"]]) for (const tax of ["darin USt | 20,00", "inkl. 20 % USt | 20,00"]) take("cents", cents, "Gesamtbetrag | 120,00", tax, more, `Rechnungsbetrag | ${cents / 100},00`);
  for (const tax of ["inkl. 20 % USt", "USt", "zzgl. USt 20 %"]) take("cents", 12000, "Gesamtbetrag | 100,00", tax + " | 20,00", "Rechnungsbetrag | 120,00");
  for (const [net, ten, twenty, cents] of [["200,00", "10,00", "20,00", 23000], ["120,00", "2,00", "20,00", 14200]])
    for (const said of ["", "zzgl. ", "inkl. "]) take("cents", cents, "Gesamtbetrag | " + net, `${said}USt 20 % | ${twenty}`, `${said}USt 10 % | ${ten}`, `Rechnungsbetrag | ${cents / 100},00`);
  // A third rate without tax, two amounts of one rate, and one of them named once more.
  take("cents", 14200, "Gesamtbetrag | 120,00", "USt 20 % | 20,00", "USt 10 % | 2,00", "USt 0 % | 0,00", "Rechnungsbetrag | 142,00");
  for (const twenty of [["6,00", "20,00"], ["20,00", "6,00"]]) take("cents", 26600, "Gesamtbetrag | 230,00", ...twenty.map((cents) => "USt 20 % | " + cents), "USt 10 % | 10,00", "Rechnungsbetrag | 266,00");
  take("cents", 14200, "USt 20 % von 100,00 | 20,00", "Gesamtbetrag | 120,00", "USt 20 % | 20,00", "USt 10 % | 2,00", "Rechnungsbetrag | 142,00");
  // The tax of each article, and what a rate comes to, also where the one of an article is named once more.
  for (const [each, ...all] of [[["16,00", "4,00"], "USt | 22,00"], [["10,00", "10,00"]], [["16,00", "4,00", "16,00"]], [["16,00", "4,00", "4,00"], "USt | 22,00"]])
    take("cents", 14200, ...each.map((one) => "USt 20 % | " + one), "Gesamtbetrag | 120,00", "USt 20 % | 20,00", "USt 10 % | 2,00", ...all, "Rechnungsbetrag | 142,00");
  // The largest of them may happen to be the sum of the others and is one of them all the same, as the totals tell.
  for (const name of ["Gesamtbetrag", "Nettobetrag", "Zwischensumme"]) for (const again of [[], ["USt 20 % | 4,00"]])
    take("cents", 112000, ...again, name + " | 1.000,00", "USt 20 % | 4,00", "USt 20 % | 16,00", "USt 20 % | 20,00", "USt 10 % | 80,00", "Rechnungsbetrag | 1.120,00");
  // Each rate by itself: of one all amounts count, of the other only the largest.
  for (const ten of [["30,00", "50,00", "80,00"], ["50,00", "30,00", "80,00", "50,00"]])
    take("cents", 112000, "Gesamtbetrag | 1.000,00", ...["4,00", "16,00", "20,00", "4,00"].map((one) => "USt 20 % | " + one), ...ten.map((one) => "USt 10 % | " + one), "USt | 120,00", "Rechnungsbetrag | 1.120,00");
  // Two totals that differ by just one reading's tax tell which it is: another one may come to a total by chance. So may the amount of another tax.
  const rated = [...["4,00", "16,00", "20,00"].map((one) => "USt 20 % | " + one), ...["30,00", "50,00", "80,00"].map((one) => "USt 10 % | " + one)];
  for (const all of ["USt", "Umsatzsteuer gesamt", "Summe Steuer"]) take("cents", 122000, "Steuerfrei | 220,00", "Gesamtbetrag | 1.120,00", ...rated, all + " | 100,00", "Rechnungsbetrag | 1.220,00");
  for (const other of ["Versicherungssteuer", "zzgl. Versicherungssteuer"]) take("cents", 210000, "Gesamtbetrag | 1.800,00", ...rated, other + " | 100,00", "Rechnungsbetrag | 2.100,00");
  // Two totals tell of the tax between them only where nothing is taken off there. A line that puts the tax into a total is believed.
  take("cents", 110000, "Gesamtbetrag | 1.000,00", ...rated.slice(0, 3), "USt 10 % | 80,00", "Rechnungsbetrag | 1.120,00", "Anzahlung | 20,00", "Zu zahlen | 1.100,00");
  take("cents", 141000, "Rechnungsbetrag | 1.510,00", "Rabatt | 100,00", "Summe | 1.200,00", "USt 20 % | 200,00", "USt 10 % | 10,00", "Zu zahlen | 1.410,00");
  take("cents", 141000, "Gesamtbetrag | 1.200,00", "USt 20 % | 200,00", "USt 10 % | 10,00", "Anzahlung | 0,00", "Zu zahlen | 1.410,00");
  take("cents", 141000, "Gesamtbetrag | 1.200,00 EUR", "USt 20 % | 200,00 EUR", "USt 10 % | 10,00 EUR", "Anzahlung USD 0,00", "Zu zahlen | 1.410,00 EUR");
  take("cents", 141000, "Gesamtbetrag | 1.200,00", "USt 20 % | 200,00", "USt 10 % | 10,00", "Zu zahlen | 1.410,00 nach Rabatt");
  take("cents", 141000, "Anzahlung USD 5,00", "Rechnungsbetrag | 1.510,00 EUR", "Rabatt | 100,00 EUR", "Summe | 1.200,00 EUR", "USt 20 % | 200,00 EUR", "USt 10 % | 10,00 EUR", "Zu zahlen | 1.410,00 EUR");
  take("cents", 0, "Gesamtbetrag | 1.000,00", "darin USt 20 % | 20,00", "darin USt 10 % | 10,00", "Rechnungsbetrag | 1.030,00");
  // Nor does it matter how many rates there are.
  const many = [5, 7, 10, 13, 19, 20].flatMap((percent) => [9, 9, 18].map((times) => `USt ${percent} % | ${times * percent},00`)), last = (...some) => some.map((one) => "USt 21 % | " + one);
  take("cents", 5449800, "Gesamtbetrag | 46.200,00", ...many, ...last("2.100,00", "2.100,00", "4.200,00"), "USt | 8.298,00", "Rechnungsbetrag | 54.498,00");
  take("cents", 3780000, "Gesamtbetrag | 32.400,00", ...many, ...last("1.701,00", "1.701,00", "3.402,00"), "USt | 5.400,00", "Rechnungsbetrag | 37.800,00");
  for (const [cents, ...off] of [[50000, "Rabatt | 100,00"], [50000, "Rabatt | 60,00", "Nachlass | 40,00"], [50000, "Rabatt | 60,00", "Nachlass | 40,00", "Abzüglich insgesamt | 100,00"], [0, "Rabatt | 100,00", "Nachlass | 100,00"], [0, "Rabatt | 100,00", "Nachlass | 50,00"], [0, "Rabatt | 100,00", "zzgl. Versand | 10,00"]])
    for (const again of [[], ["Rechnungsbetrag | 500,00"]]) take("cents", cents, ...again, "Gesamtbetrag | 600,00", ...off, "Rechnungsbetrag | 500,00");
  // Where nobody knows which amount a name stands for, nothing else makes that clear.
  take("cents", 0, "zzgl. USt", "Gesamtbetrag 100,00 | 20,00 netto", "Rabatt 100,00");
  // A payment below the total leaves less to pay, also one that is as much as the discount above.
  for (const paid of ["abzüglich Anzahlung", "Ihre Zahlung vom 03.12.2026", "Akontozahlung", "Teilzahlung", "Abschlag"])
    for (const rest of [[], ["Restbetrag | 400,00"], ["Rest | 400,00"]]) take("cents", 0, "Gesamtbetrag | 600,00", "Rabatt | 100,00", "Rechnungsbetrag | 500,00", paid + " | 100,00", ...rest);
  take("cents", 30000, "Zu zahlen | 300,00", "Gesamtbetrag | 1.200,00", "Ihre Zahlung vom 03.12.2026 | 900,00");
  // An amount that has a name of its own beside the total is no tax, for all that it would fit.
  for (const more of ["zzgl. Versand 100,00", "Anzahlung 100,00"]) take("cents", 0, "Zu zahlen 600,00 inkl. USt | " + more);
  for (const tax of ["100,00", "darin USt 100,00"]) take("cents", 60000, "Zu zahlen 600,00 inkl. USt | " + tax);
  // "1 250,00" may be more than the total, or a quantity and a price. It is never taken itself.
  for (const lines of [["Summe | 500,00", "Gesamtbetrag | 1 250,00"], ["Gesamtbetrag", "500,00", "1 250,00"], ["Gesamtbetrag | 500,00", "Endpreis | 1 250,00"], ["Gesamtbetrag | 1 250,00"]]) take("cents", 0, ...lines);
  take("cents", 48600, "Schlauch | 2 405,00", "Netto | 405,00", "USt | 81,00", "Gesamtbetrag | 486,00");
  take("cents", 50000, "Zu zahlen | 500,00", "Gesamtbetrag | 1 250,00", "Anzahlung | 750,00");
  // What is taken off is read like any other amount: with its thousands, and in euro.
  take("cents", 0, "Gesamtbetrag | 736,00 EUR", "Anzahlung | EUR 1 250,00", "Zu zahlen | 486,00 EUR");
  for (const whole of ["1.736,00", "1 736,00"]) take("cents", 48600, "Gesamtbetrag | " + whole, "Anzahlung | 1 250,00", "Zu zahlen | 486,00");
  for (const [cents, off] of [[0, "14,00 USD"], [48600, "14,00 EUR"], [48600, "− 14,00"], [48600, "EUR -14,00"]]) take("cents", cents, "Gesamtbetrag | 500,00 EUR", "Nachlass | " + off, "Rechnungsbetrag | 486,00 EUR");
  for (const off of ["-1 250,00", "Gutschein | − 1 250,00", "minus Gutschein | 1 250,00"]) take("cents", 48600, "Gesamtbetrag | 1.736,00", off, "Rechnungsbetrag | 486,00");
  // What is added to a total makes it less than the whole, if nothing else names the sum.
  for (const more of ["+ Versandkosten | 6,00", "Versandkosten | + 6,00", "Versandkosten +6,00", "plus Versand | 6,00", "zzgl. Versand | 6,00"]) {
    take("cents", 0, "Gesamtbetrag | 486,00", more);
    take("cents", 48600, "Warenwert | 480,00", more, "Gesamtbetrag | 486,00");
    take("cents", 48600, "Gesamtbetrag | 486,00", "Warenwert | 480,00", more);
  }
  take("cents", 48600, "Gesamtbetrag | 486,00", "+ 20 % USt | 81,00", "Tel. +43 3152 1234");
  // That is so for the tax alone, not for shipping that costs as much by chance.
  for (const more of ["+ Versand 81,00", "zzgl. Versand | 81,00", "+ Montage | 405,00", "zzgl. Versand inkl. 20 % USt | 81,00"]) take("cents", 0, "Gesamtbetrag 486,00", more);
  for (const more of ["zzgl. Versand inkl. 20 % USt | 81,00", "zzgl. Versand inkl. USt | 6,00", "zzgl. Tabaksteuer | 6,00"]) take("cents", 0, "Netto | 405,00", "USt | 81,00", "Gesamtbetrag | 486,00", more);
  for (const more of ["Versand | 6,00", "Versand inkl. USt | 6,00", "Versand inkl. 20 % USt | 81,00", "Montage netto | 405,00"]) for (const name of ["Summe", "Brutto"]) take("cents", 0, name + " | 486,00", more);
  for (const more of ["Versand inkl. USt 81,00", "Montage netto 405,00"]) take("cents", 0, "Gesamtbetrag 486,00 | " + more);
  take("cents", 48600, "Summe | 486,00", "Warenwert netto | 405,00", "USt | 81,00");
  // Below a heading what is called net is not the total, however large it is, and a row of a table says nothing of what comes to one.
  take("cents", 0, "Gesamtbetrag", "MwSt. 20 %", "20,10", "Summe netto 522,70");
  take("cents", 0, "Gesamtbetrag | 486,60", "Netto | USt-Satz | USt | Summe", "405,50 | 20 % | 81,10 | 486,60", "Rechnungsbetrag | 567,70");
  take("cents", 0, "Gesamtbetrag | 405,00", "Rechnungsbetrag | 486,00", "Versand inkl. 20 % USt");
  for (const tax of ["Umsatzsteuer 20 %", "gesetzliche MwSt."]) take("cents", 48600, "Gesamtbetrag | 405,00", tax, "Rechnungsbetrag | 486,00");
  take("cents", 48600, "Gesamtbetrag | 405,00", "Rechnungsbetrag inkl. 20 % USt | 486,00");
  for (const tax of ["USt-Anteil", "darin enthaltene gesetzliche USt 20 %", "Im Betrag sind 20 % MwSt. enthalten", "Enthält 20 % USt gem. UStG", "20 % Mehrwertsteuer auf 405,00"]) for (const name of ["Summe", "Gesamtbetrag"]) take("cents", 48600, name + " | 486,00", tax + " | 81,00");
  // All of it together has to lead there, be it to the net amount.
  for (const [cents, goods] of [[0, "480,00"], [48600, "474,00"]]) take("cents", cents, "Gesamtbetrag | 486,00", "Warenwert | " + goods, "+ Versand | 6,00", "+ Verpackung | 6,00");
  for (const [cents, goods] of [[0, "540,00"], [48600, "594,00"]]) take("cents", cents, "Gesamtbetrag | 486,00", "Listenpreis | " + goods, "Rabatt | 54,00", "Nachlass | 54,00");
  for (const [cents, goods] of [[0, "380,00"], [48600, "400,00"]]) take("cents", cents, "Gesamtbetrag | 486,00", "Warenwert | " + goods, "zzgl. Versand | 5,00", "Netto | 405,00", "USt | 81,00");
  take("cents", 0, "Netto | 405,00", "USt | 81,00", "Gesamtbetrag | 486,00", "zzgl. Versand | 6,00");
  // Two rates of the tax beside each other, be their net amounts there or not.
  for (const taxes of ["USt 10 % | 36,55 | USt 20 % | 14,00", "10 % USt 36,55 | 20 % USt 14,00", "USt 10 % von 365,45 | 36,55 | USt 20 % von 70,00 | 14,00"]) take("cents", 48600, "Summe | 435,45", taxes, "Gesamt | 486,00");
  take("cents", 0, "Summe | 435,45", "USt-Basis | 50,55 | USt | 8,00", "Gesamt | 486,00");
  // A third paid in advance leaves the net amount without the tax, by chance. What is called net is no whole amount, though.
  for (const last of ["Zu zahlen", "Rechnungsbetrag"]) take("cents", 40000, "Netto | 500,00", "USt 20 % | 100,00", "Gesamtbetrag | 600,00", "abzüglich Anzahlung | 200,00", last + " | 400,00");
  // A row adds up with all of its amounts, or it names no total.
  take("cents", 0, "Gesamtbetrag 100,00 netto | 20,00 USt | 5,00 USt | 120,00 brutto");
  for (const row of ["100,00 | 20,00 | 120,00", "300,00 | 30,00 | 100,00 | 20,00 | 450,00", "50,00 | 5,00 | 50,00 | 10,00 | 115,00", "100,00 | 100,00 | 20,00 | 120,00"]) take("cents", Number(row.split(" | ").at(-1).replace(",", "")), "Gesamtbetrag | " + row);
  take("cents", 0, "Gesamtbetrag | 2,50 | 100,00 | 20,00 | 120,00");
});

test("a payment code is read, any other left alone", () => {
  const code = { name: "Muster GmbH", iban: account, cents: 48600, reference: "Rechnung 2026-0412" };
  assert.deepEqual(payCode(epcPayload(code)), { payee: "Muster GmbH", iban: account, cents: 48600, number: "2026-0412", named: true });
  const lines = (...rest) => ["BCD", "001", "1", "SCT", "MUSTATWW", "Muster  GmbH", "AT61 1904 3002 3457 3201", ...rest].join("\r\n");
  assert.deepEqual(payCode(lines()), { payee: "Muster GmbH", iban: account, cents: 0, number: "", named: false });
  assert.deepEqual(payCode(lines("EUR7,5", "", "RF18539007547034")), { payee: "Muster GmbH", iban: account, cents: 750, number: "RF18539007547034", named: false });
  for (const [reference, number] of [["2026-0412", "2026-0412"], ["RE 4711 vom 28.12.2026", "4711"], ["KdNr 33001, ReNr: 4711", "4711"], ["Rechnung 11, Rechnung 12", ""], ["Spende", ""], ["Mitgliedsbeitrag 2026", ""], ["Danke für Ihren Einkauf", ""]])
    assert.equal(payCode(lines("EUR1", "", "", reference)).number, number, reference);
  assert.equal(payCode(lines().replace("Muster  GmbH", "B\ufffdckerei")).payee, "");
  for (const text of ["", "https://example.org/survey?r=1", "BCD", lines().replace("SCT", "XXX"), lines().replace("001", "003"), lines().replace("3201", "3202"), "_R1-AT1_KASSE_1_2026-12-29T17:42:08_1,00_0,00_0,00_0,00_0,00_a_b_c_d"]) assert.equal(payCode(text), null, text);
});

test("code and text together: where they contradict each other, neither counts", () => {
  const code = { payee: "Muster GmbH", iban: account, cents: 48600, number: "" }, text = { day: "2026-12-28", due: "", numbers: ["2026-0412"], totals: [48600], ibans: [account] };
  const whole = { payee: "Muster GmbH", iban: account, cents: 48600, number: "2026-0412", day: "2026-12-28", due: "", code: true, text: true, differs: [] };
  assert.deepEqual(invoiceOf([code], text), whole);
  assert.deepEqual(invoiceOf([code], null), { ...whole, number: "", day: "", text: false });
  assert.deepEqual(invoiceOf([], text), { ...whole, payee: "", code: false });
  assert.deepEqual(invoiceOf([code], { ...text, ibans: [other] }), { ...whole, iban: "", differs: ["iban"] });
  assert.deepEqual(invoiceOf([code], { ...text, totals: [47628] }), { ...whole, cents: 0, differs: ["cents"] });
  // One of two codes has the discount: the text says which amount is the invoice's.
  const less = { ...code, cents: 47628 };
  assert.equal(invoiceOf([less, code], text).cents, 48600);
  assert.equal(invoiceOf([less, code], null).cents, 0);
  // A page that was not looked at may have the other one.
  assert.deepEqual([invoiceOf([code], null, [], false).cents, invoiceOf([code], text, [], false).cents], [0, 48600]);
  // Two numbers said to be the invoice's. One written shorter is the same, and one that says nothing of itself may be the payment's.
  assert.deepEqual(invoiceOf([{ ...code, number: "2026-0413", named: true }], text), { ...whole, number: "", differs: ["number"] });
  for (const like of [{ number: "0412", named: true }, { number: "RE2026/0412", named: true }, { number: "20260412", named: true }, { number: "200033001", named: false }]) assert.deepEqual(invoiceOf([{ ...code, ...like }], text), whole);
  const numbered = (one, ...codes) => invoiceOf(codes.map((number) => ({ ...code, number, named: true })), { ...text, numbers: [one] }).number;
  assert.deepEqual([numbered("2026-123", "2026-12"), numbered("A-100", "B-100"), numbered("R-100", "RE-100"), numbered("4711", "4711/2026"), numbered("4711", "4711", "4712")], ["", "", "R-100", "4711", ""]);
  // Two companies' codes, and two accounts of one in its text.
  assert.equal(invoiceOf([code, { ...code, iban: other }], null), null);
  assert.equal(invoiceOf([], { ...text, ibans: [account, other] }).iban, "");
  assert.equal(invoiceOf([code], { ...text, ibans: [other, account] }).iban, account);
  // Collected from the organization's own account, which is not where to pay.
  assert.deepEqual([invoiceOf([], text, [account]).iban, invoiceOf([code], text, [account]).iban], ["", ""]);
  assert.equal(invoiceOf([], { day: "", due: "", numbers: [], totals: [], ibans: [] }), null);
});

test("of several totals or numbers in the text, a code says which one counts", () => {
  const code = { payee: "Muster GmbH", iban: account, cents: 48600, number: "2026-0412", named: true };
  const together = (codes, lines, all = true) => {
    const { cents, number, differs } = invoiceOf(codes, invoiceText(words(lines), now), [], all);
    return [cents, number, differs.join()];
  };
  const totals = ["Gesamtbetrag 500,00", "Rechnungsbetrag 486,00"], numbers = ["Rechnungsnummer 2026-0398", "Rechnungsnummer 2026-0412"];
  assert.deepEqual(together([code], [...totals, ...numbers]), [48600, "2026-0412", ""]);
  // A page that was not looked at may have the code for the other one. A total that is for sure needs none.
  assert.deepEqual([together([code], totals, false), together([code], totals.slice(1), false)], [[0, "2026-0412", ""], [48600, "2026-0412", ""]]);
  // It is none of them: neither counts, and the form says so.
  assert.deepEqual(together([{ ...code, cents: 47000, number: "2026-0499" }], [...totals, ...numbers]), [0, "", "cents,number"]);
  // One for each of them, or a number that may be the payment's: nothing says which one it is.
  assert.deepEqual(together([code, { ...code, cents: 50000, number: "2026-0398" }], [...totals, ...numbers]), [0, "", ""]);
  assert.deepEqual(together([{ ...code, number: "200033001", named: false }], numbers), [48600, "", ""]);
  // A sum below a larger amount is not for sure either. The code may mean the one or the other, if that adds up.
  const paid = (cents, ...lines) => together([{ ...code, cents }], lines).filter((_, i) => i !== 1);
  for (const [cents, ...lines] of [[48600, "Gesamtpreis 405,00 inkl. Versand", "Umsatzsteuer | 81,00 | 486,00"], [40500, "Gesamtpreis 405,00 inkl. Versand", "Umsatzsteuer | 81,00 | 486,00"], [48600, "Kaution 900,00", "Gesamtbetrag 486,00"]])
    assert.deepEqual(paid(cents, ...lines), [cents, ""]);
  for (const lines of [["Kaution 900,00", "Gesamtbetrag 486,00"], [...totals, "Bereits bezahlt 900,00"]]) assert.deepEqual(paid(90000, ...lines), [0, "cents"]);
  for (const [less, cents, ...rest] of [["Nachlass", 48600, ""], ["Nachlass", 50000, ""], ["Nachlass 14,00", 48600, ""], ["Nachlass 14,00", 50000, "cents"]])
    assert.deepEqual(paid(cents, "Netto 416,67", "Umsatzsteuer 83,33", "Gesamtbetrag 500,00", less, "Rechnungsbetrag 486,00"), [rest[0] ? 0 : cents, ...rest]);
  // A sum that does not add up may be of anything, and contradicts no code.
  assert.deepEqual(paid(48600, "Summe Stunden 12,00"), [48600, ""]);
  // Without a code all of it stays open.
  const { cents, number } = invoiceOf([], invoiceText(words([...totals, ...numbers]), now));
  assert.deepEqual([cents, number], [0, ""]);
});

test("accounts are found in a line, with or without blanks", () => {
  assert.deepEqual(ibansIn("Bank: IBAN AT61 1904 3002 3457 3201 BIC MUSTATWW | IBAN:" + other), [account, other]);
  assert.deepEqual(ibansIn("iban" + account.toLowerCase() + ", UID ATU12345678, FN 123456a, AT61 1904 3002 3457 3202"), [account]);
  assert.deepEqual(ibansIn("FR492004101005IBAN000000142"), ["FR492004101005IBAN000000142"]);
  // The beginning of a longer number is none; what stands apart is another word.
  for (const text of [account + "9", "AT61 1904 3002 3457 32019", account + "BIC", "X" + account]) assert.deepEqual(ibansIn(text), [], text);
  for (const text of [account + ".", account + "/MUSTATWW", "AT61 1904 3002 3457 3201 9"]) assert.deepEqual(ibansIn(text), [account], text);
});

test("the company is the contact with its account or name, if there is just one", () => {
  const contact = (ID, Label, iban, more) => ({ ID, Kind: "contact", Data: { Label, Fields: iban ? { iban } : {}, ...more } });
  const rows = [contact("a", "Bäckerei Krume Ges.m.b.H.", ""), contact("b", "Muster GmbH", "AT61 1904 3002 3457 3201"), contact("c", "Doppelt", ""), contact("d", "doppelt", ""), contact("e", "Früher", "", { Retired: true }),
    { ID: "f", Kind: "bill", Data: { Contact: "a", Fields: { iban: other } } }];
  const is = (wanted, iban, payee) => assert.equal(issuerOf(rows, { iban, payee }), wanted, payee);
  is("b", account, "Anders genannt");
  is("a", other, "");
  is("a", "", "BAECKEREI KRUME GMBH");
  is("b", "", "Muster GmbH");
  for (const name of ["Doppelt", "Früher", "Unbekannt", "", "—"]) is("", "", name);
  rows.push(...["Друга фирма 1", "Café Renée", "करण"].map((Label) => ({ ID: Label, Kind: "contact", Data: { Label } })));
  is("Café Renée", "", "CAFE RENEE");
  for (const name of ["Фирма 1", "किरण"]) is("", "", name);
  rows.push({ ID: "g", Kind: "expense", Data: { Contact: "b", Fields: { iban: other } } });
  is("", other, "");
});
