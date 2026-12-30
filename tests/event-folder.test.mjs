// The event folder: its sheets, which wallets and amounts stand on them, how
// they go on on a further page, and that nothing leaves the paper.
import test from "node:test";
import assert from "node:assert/strict";
import { documentRequest, folderSheets } from "../web/documents.js";
import { denom } from "../web/domain.js";
import { eventFolder } from "../web/event-folder.js";

const all = ["issue", "counts", "prices", "forms"];
const row = (ID, Kind, Data) => ({ ID, Kind, Revision: 1, Data });
const wallet = (ID, Label, more = {}) => row(ID, "wallet", { Label, ...more });
const first = (Kind, Wallet, Amount, Pieces) => row(Kind + Wallet, Kind, { Phase: "Anfang", Wallet, Amount, Pieces });
const price = (Label, Amount, more = {}) => row("price" + Label, "price", { Label, Amount, Category: "Getränk", Unit: "0,5 l", Status: "Freigegeben", ...more });
const facts = (rows, more = {}) => ({ event: "Test fair", organization: "Test brigade", starts: "2027-06-19", ends: "2027-06-20", rows, release: "1234abc", at: new Date("2027-06-18T16:05:00Z"), ...more });

// The texts of each page as they stand on it, from its top left corner in mm.
async function printed(pdf) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }), read = await task.promise, pages = [];
  for (let n = 1; n <= read.numPages; n++) {
    const page = await read.getPage(n), [, , width, height] = page.view;
    assert.ok(Math.abs(width - 595.28) < 0.01 && Math.abs(height - 841.89) < 0.01, "page " + n + " is A4");
    pages.push(
      (await page.getTextContent()).items
        .filter((item) => item.str.trim())
        .map((item) => ({ text: item.str.replaceAll("\u00a0", " "), x: (item.transform[4] / 72) * 25.4, y: 297 - (item.transform[5] / 72) * 25.4, width: (item.width / 72) * 25.4 })),
    );
  }
  await task.destroy();
  return pages;
}
const texts = (page) => page.map((item) => item.text);
// The text that stands on the same line to the right of another.
const beside = (page, text) => {
  const at = page.find((item) => item.text === text);
  assert.ok(at, "no " + text);
  return page.filter((item) => Math.abs(item.y - at.y) < 0.5 && item.x > at.x).sort((a, b) => a.x - b.x).map((item) => item.text);
};

const fair = [
  row("bar", "bar", { Label: "Main bar" }),
  // In the order they were made; the sheets go by name, 2 before 10.
  wallet("w10", "Bar 10", { Bar: "bar" }),
  wallet("w2", "Bar 2", { Bar: "bar", Fields: { suggestedFloatCents: "9900" } }),
  wallet("w1", "Bar 1", { Fields: { suggestedFloatCents: "5000", suggestedPieces: '{"1000":3,"500":4,"3":7}' } }),
  wallet("old", "Old wallet", { Retired: true }),
  first("plan", "w2", 20000, { 1000: 10, 500: 20 }),
  first("plan", "w10", 12345, null),
  first("count", "w10", 12350, { 10000: 1, 2000: 1, 200: 1, 50: 3 }),
  price("Juice", 250),
  price("Beer", 400, { Fields: { allergens: "A" } }),
  price("Bread", 150, { Category: "Essen", Unit: "" }),
  price("Draft", 999, { Status: "Entwurf" }),
];

test("the folder holds a list to sign, a sheet per wallet, the prices and lines to fill in", async () => {
  const { pages, pdf } = eventFolder(facts(fair), all, "en");
  assert.deepEqual(pages, { issue: 1, counts: 3, prices: 1, forms: 2 });
  const sheets = await printed(pdf);
  assert.equal(sheets.length, 7);
  const titles = ["Wallet issue list", "Cash count sheet Bar 1", "Cash count sheet Bar 2", "Cash count sheet Bar 10", "Price list", "Income", "Expenses"];
  for (const [i, sheet] of sheets.entries()) {
    assert.deepEqual(texts(sheet).slice(0, 4), ["Test fair", "Test brigade", titles[i], "2027-06-19 – 2027-06-20"], "page " + (i + 1));
    assert.deepEqual(texts(sheet).slice(-2), ["Printed 2027-06-18, 18:05 · BONFIRE 1234abc", "Page " + (i + 1) + " of 7"]);
  }
  // What was counted comes before what was planned, and that before what is suggested.
  const [issue, one, two, ten, prices, income, expenses] = sheets;
  assert.deepEqual(["Bar 1", "Bar 2", "Bar 10", "Total"].map((name) => beside(issue, name)), [["50,00"], ["200,00"], ["123,50"], ["373,50", "3 wallets"]]);
  assert.ok(!texts(issue).includes("Old wallet"));
  // The sheet asks for each denomination at the start and at the end.
  for (const sheet of [one, two, ten]) {
    for (const cents of denom) assert.ok(texts(sheet).includes((cents / 100).toFixed(2).replace(".", ",")), String(cents));
    for (const asked of ["Opening count", "Closing count", "Counted by", "Checked by", "Date, time", "Note", "Total"]) assert.ok(texts(sheet).includes(asked), asked);
  }
  assert.ok(texts(one).includes("Change float: € 50,00"));
  assert.ok(texts(two).includes("Bar: Main bar · Change float: € 200,00"));
  assert.deepEqual([beside(one, "10,00"), beside(one, "5,00"), beside(one, "2,00")], [["3"], ["4"], []]);
  assert.deepEqual([beside(two, "10,00"), beside(two, "5,00")], [["10"], ["20"]]);
  // The opening count that was entered already stands there: pieces and value.
  assert.deepEqual([beside(ten, "100,00"), beside(ten, "0,50"), beside(ten, "5,00"), beside(ten, "Total")], [["1", "100,00"], ["3", "1,50"], ["0", "0,00"], ["123,50"]]);
  assert.ok(!texts(ten).includes("Planned"), "no plan by denomination, no column for it");
  assert.deepEqual(["Juice", "Beer (*A)", "Bread"].map((item) => beside(prices, item)), [["0,5 l", "2,50"], ["0,5 l", "4,00"], ["1,50"]]);
  assert.ok(!texts(prices).includes("Draft") && texts(prices).includes("* Allergen information: see the notice"));
  for (const sheet of [income, expenses]) assert.ok(Number(sheet.filter((item) => item.x < 25 && /^\d+$/.test(item.text)).at(-1).text) >= 20, "lines to write on");
  assert.ok(texts(income).includes("Payer") && texts(expenses).includes("Invoice issuer"));
});

test("only the sheets wanted are printed, and every sheet says how long it is", async () => {
  const some = eventFolder(facts(fair), ["issue", "forms"], "de");
  assert.deepEqual(some.pages, { issue: 1, counts: 3, prices: 1, forms: 2 });
  const sheets = await printed(some.pdf);
  assert.deepEqual(sheets.map((sheet) => texts(sheet)[2]), ["Ausgabeliste Geldtaschen", "Einnahmen", "Ausgaben"]);
  assert.deepEqual(texts(sheets[2]).slice(-2), ["Gedruckt 18.06.2027, 18:05 · BONFIRE 1234abc", "Seite 3 von 3"]);
  assert.deepEqual(eventFolder(facts(fair), [], "de"), { pages: some.pages, pdf: null });
  // On the page a sheet that would be empty says what it lacks; what was
  // unticked stays out, and what has something to show again comes along.
  const wanted = (rows, leftOut) => documentRequest("folder", { leftOut }, rows).sheets;
  assert.deepEqual([wanted(fair), wanted(fair, ["counts"]), wanted([])], [all, ["issue", "prices", "forms"], ["forms"]]);
  assert.deepEqual(folderSheets([]).map(({ lacks }) => lacks), ["No wallets yet", "No wallets yet", "No approved prices yet", ""]);
  assert.deepEqual(eventFolder(facts([]), all, "en").pages, { issue: 0, counts: 0, prices: 0, forms: 2 });
});

test("a long list goes on under its heading, and the sum stays open with an amount", async () => {
  const wallets = Array.from({ length: 40 }, (_, i) => wallet("w" + i, "Wallet " + (i + 1), i === 7 ? {} : { Fields: { suggestedFloatCents: "1000" } }));
  const prices = Array.from({ length: 90 }, (_, i) => price("Dish " + (i + 1), 100 + i, { Category: i < 50 ? "Essen" : "Getränk" }));
  const { pages, pdf } = eventFolder(facts([...wallets, ...prices]), ["issue", "prices"], "en");
  assert.deepEqual(pages, { issue: 3, counts: 40, prices: 4, forms: 2 });
  const sheets = await printed(pdf);
  for (const sheet of sheets.slice(0, 3)) for (const head of ["Wallet issue list", "Issued to"]) assert.ok(texts(sheet).includes(head));
  assert.deepEqual(sheets.slice(0, 3).flatMap(texts).filter((text) => /^Wallet \d+$/.test(text)), wallets.map((w) => w.Data.Label));
  // The amount of one wallet is not known.
  assert.deepEqual(beside(sheets[2], "Total"), ["40 wallets"]);
  assert.deepEqual(sheets.slice(3).flatMap(texts).filter((text) => /^Dish \d+$/.test(text)), prices.map((p) => p.Data.Label));
});

test("a price category goes to the next page with its heading, not without it", async () => {
  const long = "Something warm to eat ".repeat(20).trim(), tall = "Slice\n".repeat(12) + "Slice";
  for (const [category, item] of [["Getränk", "Juice"], [long, "Juice"], ["Getränk", tall], [long, tall]]) {
    const met = new Set();
    // The first category ends a little lower on the page each time.
    for (let n = 14; n <= 30; n++) {
      const dishes = Array.from({ length: n }, (_, i) => price("Dish " + (i + 1), 100, { Category: "Essen" }));
      const sheets = await printed(eventFolder(facts([...dishes, price(item, 200, { Category: category })]), ["prices"], "en").pdf);
      met.add(sheets.length);
      for (const [i, sheet] of sheets.entries()) {
        const where = n + " dishes and " + category.slice(0, 9) + ", page " + (i + 1), foot = sheet.at(-1).y;
        // Below each head, which names the unit, stands a price.
        const heads = sheet.filter((x) => x.text === "Unit").map((x) => x.y), prices = sheet.filter((x) => /^\d,\d\d$/.test(x.text)).map((x) => x.y);
        assert.ok(heads.length && Math.max(...prices) > Math.max(...heads), where + " ends with a head");
        for (const { text, y } of sheet.slice(0, -2)) assert.ok(y < foot - 3.5, where + " runs into its last line: " + text);
      }
    }
    assert.deepEqual([...met], [1, 2]);
  }
});

test("the longest names stay on the paper and off the lines below them", async () => {
  const long = (word) => (word + " ").repeat(50).slice(0, 199) + "x";
  // Ordinary words, the widest letter, and a name of a hundred lines, which only another program enters.
  for (const [what, name] of Object.entries({ long, wide: () => "W".repeat(200), tall: (word) => (word[0] + "\n").repeat(100) })) {
    const rows = [row("bar", "bar", { Label: name("Bar") }), wallet("w", name("Wallet"), { Bar: "bar" }), wallet("v", "W".repeat(200)), price(name("Dish"), 100, { Note: long("With").repeat(20), Unit: long("piece"), Category: name("Group") })];
    const sheets = await printed(eventFolder(facts(rows, { event: name("Fair"), organization: name("Brigade") }), all, "de").pdf);
    for (const [i, sheet] of sheets.entries()) {
      const foot = sheet.slice(-2), page = what + ", page " + (i + 1);
      // Drawn without the kerning it was measured with, a full line is a little longer.
      for (const { text, x, y, width } of sheet) assert.ok(x >= 14.9 && x + width <= 198 && y > 14, page + " at " + [x, y, width].map((n) => n.toFixed(1)) + ": " + text);
      for (const { text, y } of sheet.slice(0, -2)) assert.ok(y < foot[0].y - 3.5, page + " runs into its last line: " + text);
    }
    // Of a name in words nothing is left out.
    const [count] = sheets.filter((sheet) => texts(sheet).includes("Anfangszählung"));
    assert.equal(texts(count).includes("…"), what !== "long", what);
  }
});
