// Which years and which deadline the page of the reports names, without a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { donationYear, reportsPage } from "../web/reports-page.js";

const year = (Name, Starts = Name + "-01-01", Ends = Name + "-12-31") => ({ ID: "year-" + Name, Name, Starts, Ends });

test("the donations reported next are those whose time has not run out, within the fiscal year", () => {
  const long = year("Long", "2026-10-01", "2027-12-31");
  for (const [shown, day, wanted] of [[year("2026"), "2026-06-01", 2026], [year("2026"), "2027-02-28", 2026], [year("2026"), "2030-01-01", 2026], [long, "2026-11-01", 2026], [long, "2027-02-28", 2026], [long, "2027-03-01", 2027], [long, "2028-05-01", 2027]])
    assert.equal(donationYear(shown, day), wanted, shown.Name + " on " + day);
  // February ends with its own last day.
  const says = (shown, day) => /Donations of [^<]*/.exec(reportsPage({ years: [shown], year: shown, day, events: false }))[0];
  assert.equal(says(long, "2026-12-01"), "Donations of 2026, by 28 February 2027");
  assert.equal(says(long, "2027-04-01"), "Donations of 2027, by 29 February 2028");
});

test("the years stand above the reports, the newest four and the one shown", () => {
  const years = ["2024", "2021", "2023", "2025", "2022"].map((name) => year(name)), chips = (shown, list = years) =>
    [...reportsPage({ years: list, year: shown, day: "2025-06-01", events: false }).matchAll(/data-year="year-([^"]+)"[^>]*aria-pressed="(true|false)">(.*?)<\/button>/g)].map(([, id, pressed, text]) => id + (pressed === "true" ? "*" : "") + " " + text);
  assert.deepEqual(chips(years[3]), ["2022 Year 2022", "2023 Year 2023", "2024 Year 2024", "2025* Year 2025"]);
  assert.deepEqual(chips(years[1]), ["2021* Year 2021", "2023 Year 2023", "2024 Year 2024", "2025 Year 2025"]);
  assert.deepEqual(years.map((one) => one.Name), ["2024", "2021", "2023", "2025", "2022"], "the list of the years stays as it is");
  // One year alone is no choice, and a name of one's own stays as it was written.
  assert.deepEqual(chips(years[0], [years[0]]), []);
  assert.deepEqual(chips(years[0], [years[0], year("<b>Jubilee</b>", "2026-01-01", "2026-12-31")])[1], '&lt;b&gt;Jubilee&lt;/b&gt; <span translate="no">&lt;b&gt;Jubilee&lt;/b&gt;</span>');
});

test("a year that is over has a balance at its end, and events say that they have a package of their own", () => {
  const shown = year("2025"), text = (more) => reportsPage({ years: [shown], year: shown, events: false, day: "2025-06-01", ...more }).replace(/<svg.*?<\/svg>/g, "");
  assert.match(text({}), /Where we stand today/);
  assert.match(text({ day: "2026-01-01" }), /Balance at the end of the year/);
  assert.match(text({ events: true }), /One file to hand over; each event has one of its own/);
  assert.doesNotMatch(text({}), /each event/);
});
