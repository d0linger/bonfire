// Who a donation's description names with a date of birth. All people are invented.
import assert from "node:assert/strict";
import test from "node:test";
import { donorIn, nameIn } from "../web/donor-text.js";

const read = (text, day = "2026-12-31") => {
  const found = donorIn(text, day);
  return found && [found.given, found.family, found.birth, ...(found.turns ? ["turns"] : [])].join(" | ");
};

test("a name with a date of birth is read however it is written", () => {
  for (const [text, person] of [
    ["Maria Huber, 12.04.1968", "Maria | Huber | 1968-04-12"],
    ["Spende — Maria Huber, 12.04.1968", "Maria | Huber | 1968-04-12"],
    ["Spende Josef Gruber 30.09.1955", "Josef | Gruber | 1955-09-30"],
    ["Anna Berger, geb. 3.2.1979", "Anna | Berger | 1979-02-03"],
    ["Spende von Eva-Maria Leitner (17.06.1991)", "Eva-Maria | Leitner | 1991-06-17"],
    ["Spende: Dr. Paul Wimmer, *8.1.1962", "Paul | Wimmer | 1962-01-08"],
    ["Spende – Theresia Mayr-Hofer; 01.12.1949", "Theresia | Mayr-Hofer | 1949-12-01"],
    ["Spende - Hans Peter Aigner 5. 6. 1971, Dank gesendet", "Hans Peter | Aigner | 1971-06-05"],
    ["Herr Franz Moser, geboren am 21.11.1983", "Franz | Moser | 1983-11-21"],
    ["SPENDE MARIA MAYR-HOFER 12.04.1968", "Maria | Mayr-Hofer | 1968-04-12"],
    ["  Spende  -  Dr.Paul   Wimmer ,  geb. am:  8. 1. 1962 ", "Paul | Wimmer | 1962-01-08"],
  ]) assert.equal(read(text), person, text);
});

test("a family name written first is turned round, and the page offers to turn it back", () => {
  assert.equal(read("Moser Franz 21.11.1983"), "Franz | Moser | 1983-11-21 | turns");
  assert.equal(read("Moser Franz Josef 21.11.1983"), "Franz Josef | Moser | 1983-11-21 | turns");
  // Which of them is the first name cannot be told: as written.
  assert.equal(read("Ernst Walter 21.11.1983"), "Ernst | Walter | 1983-11-21 | turns");
  assert.equal(read("Xaveria Beispiel 21.11.1983"), "Xaveria | Beispiel | 1983-11-21 | turns");
});

test("a donation without a person and a date of birth names nobody", () => {
  for (const text of [
    "", "anonym", "Stammtisch Linde", "Spende vom 12.04.2026", "Reiter Transporte GmbH", "Maria Huber GmbH, 12.04.1968", "Spende Florianifeier 03.05.2026", "Theresia Aigner",
    "Maria Huber, 31.02.1968", "Maria Huber, 12.04.68", "Nikolausaktion 06.12.2026", "Spende Familie Berger", "Nachbarn Feldgasse",
    "Spende Frühschoppen Feuerwehrhaus 03.05.2015", "Maria Huber, 12.04.1899", "Maria Huber, 12.04.19681", "Danke an Maria Huber, 12.04.1968",
    "SPORTVEREIN MUSTERSTADT, 12.04.1968", "Gemeinde Musterdorf 12.04.1968",
  ]) assert.equal(read(text), null, text);
  assert.equal(read("Anna Ag-Müller, 12.04.1968"), "Anna | Ag-Müller | 1968-04-12");
  // The age counts from the day of the donation.
  assert.equal(read("Maria Huber, 12.04.2010", "2023-06-01"), null);
  assert.equal(read("Maria Huber, 12.04.2010", "2024-04-11"), null);
  assert.equal(read("Maria Huber, 12.04.2010", "2024-04-12"), "Maria | Huber | 2010-04-12");
  assert.equal(read("Maria Huber, 12.04.1915", "2026-04-11"), "Maria | Huber | 1915-04-12");
  assert.equal(read("Maria Huber, 12.04.1915", "2026-04-12"), null);
});

test("a name without a date of birth fills the dialog in, where it surely is a person's", () => {
  const named = (text) => { const found = nameIn(text); return found && found.given + " | " + found.family + " | " + found.birth; };
  for (const [text, person] of [["Theresia Aigner", "Theresia | Aigner | "], ["Spende von Aigner Theresia", "Theresia | Aigner | "], ["SPENDE HANS PETER AIGNER", "Hans Peter | Aigner | "]]) assert.equal(named(text), person, text);
  for (const text of ["Stammtisch Linde", "Nachbarn Feldgasse", "Reiter Transporte GmbH", "anonym", "", "Theresia", "Ernst Walter", "Theresia Aigner Florianifeier 2026", "Maria Huber GmbH", "Franz Moser KG", "Anna Berger Verein", "MARIA HUBER GMBH"]) assert.equal(named(text), null, text);
});
