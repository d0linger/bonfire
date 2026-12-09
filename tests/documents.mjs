import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "./english-browser.mjs";
import { createServer } from "node:http";
const { outputFiles } = await build({
  stdin: {
    contents: `export * from "./web/exchange.js"; export * from "./web/historical.js"; export * from "./web/templates.js"; export {zipSync,unzipSync,strToU8,strFromU8} from "fflate";`,
    resolveDir: process.cwd(),
  },
  format: "iife",
  globalName: "bonfire",
  bundle: true,
  write: false,
});
const server = createServer((req, res) => {
  res.setHeader(
    "Content-Type",
    req.url === "/lib.js" ? "application/javascript; charset=utf-8" : "text/html; charset=utf-8",
  );
  res.end(
    req.url === "/lib.js"
      ? outputFiles[0].contents
      : '<script src="/lib.js"></script>',
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.BONFIRE_BROWSER || undefined,
    headless: true,
  });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const result = await page.evaluate(async () => {
    const b = window.bonfire;
    const rows = [
      {
        ID: "fiktiv",
        Revision: 1,
        Kind: "income",
        Data: {
          Date: "2026-07-15",
          Label: 'Übung; zwei "Gläser"',
          Amount: 305,
          Method: "Bar",
        },
      },
    ];
    const csv = await b.csv(rows),
      workbook = b.workbook(rows);
    const check = async (file) => {
      const [r] = await b.preview(file, rows);
      return [r.amount, r.label, r.date, r.status];
    };
    const journal = [
      await check(new File([csv], "test.csv")),
      await check(new File([workbook], "test.xlsx")),
    ];
    const contents = b.unzipSync(new Uint8Array(await workbook.arrayBuffer()));
    const sheet = "xl/worksheets/sheet1.xml";
    const withExtraColumn = b.strFromU8(contents[sheet]).replace(/<\/row>(?=<\/sheetData>)/, '<c r="AD2"><v>9999</v></c></row>');
    if (!withExtraColumn.includes("AD2")) throw Error("Invalid workbook fixture");
    const extraColumn = await check(new File([b.zipSync({ ...contents, [sheet]: b.strToU8(withExtraColumn) })], "outside-column.xlsx"));
    // The history fixtures below reuse the export's package with one sheet of their own,
    // without the reviewer's sheet the export adds for people.
    contents["xl/workbook.xml"] = b.strToU8(b.strFromU8(contents["xl/workbook.xml"]).replace(/<sheet name="[^"]*" sheetId="2"[^>]*\/>/, ""));
    delete contents["xl/worksheets/sheet2.xml"];
    contents["xl/worksheets/sheet1.xml"] = b.strToU8(
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="A2" t="inlineStr"><is><t>Übung</t></is></c><c r="B2" t="inlineStr"><is><t>15.07.</t></is></c><c r="C2"><v>3.05</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Gesamtsumme</t></is></c><c r="C3"><f>SUM(C2:C2)</f><v>8.2</v></c></row></sheetData></worksheet>',
    );
    const history = new File([b.zipSync(contents)], "synthetisch.xlsx");
    const d1 = await b.historyPreview(history, "D1", "2025"),
      d8 = await b.historyPreview(history, "D8", "2026");
    const variant = { ...contents };
    const textCell = (ref, text) =>
      '<c r="' + ref + '" t="inlineStr"><is><t>' + text + "</t></is></c>";
    variant["xl/worksheets/sheet1.xml"] = b.strToU8(
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">' +
        textCell("A1", "Datum") +
        textCell("B1", "Beschreibung") +
        textCell("C1", "Ausgaben") +
        textCell("D1", "Globalbudget") +
        '</row><row r="2"><c r="A2"><v>45999</v></c>' +
        textCell("B2", "Marktgemeinde Musterort") + textCell("E2", "Beschreibung") +
        '<c r="C2"><v>0</v></c><c r="D2"><v>19</v></c></row><row r="3">' +
        textCell("B3", "Fehlender Wert") +
        '<c r="C3"/></row><row r="4"><c r="C4"><v>-12.50</v></c></row></sheetData></worksheet>',
    );
    const alternative = await b.historyPreview(
      new File([b.zipSync(variant)], "varianten.xlsx"),
      "D1",
      "2025",
    );
    const budgetOnly = b.strFromU8(variant[sheet])
      .replace('</row><row r="2">', '<c r="F1"><v>2025</v></c></row><row r="2">')
      .replace("Ausgaben", "Globalbudget 2025")
      .replace("Marktgemeinde Musterort", "Globalbudget 2025");
    const budgetRows = await b.historyPreview(
      new File([b.zipSync({ ...variant, [sheet]: b.strToU8(budgetOnly) })], "budget.xlsx"),
      "D1",
      "2025",
    );
    if (budgetRows.some((r) => /^[CD]\d+$/.test(r.cell)))
      throw Error("A dated budget column appeared in the journal preview");
    const repeated = budgetOnly.replace(/<sheetData>[\s\S]*?<\/sheetData>/, "<sheetData>" +
      '<row r="1">' + textCell("A1", "Datum") + textCell("B1", "Beschreibung") +
      textCell("C1", "Ausgaben") + '</row><row r="2">' + textCell("A2", "01.05.") +
      textCell("B2", "Training receipt") + '<c r="C2"><v>8</v></c></row><row r="3">' +
      textCell("A3", "Datum") + textCell("B3", "Beschreibung") + textCell("C3", "Globalbudget 2025") +
      '<c r="F3"><v>2025</v></c></row><row r="4">' + textCell("A4", "02.05.") +
      textCell("B4", "Budget entry") + '<c r="C4"><v>9</v></c></row></sheetData>');
    const refreshed = await b.historyPreview(
      new File([b.zipSync({ ...variant, [sheet]: b.strToU8(repeated) })], "repeated.xlsx"), "D1", "2025",
    );
    if (!refreshed.some((r) => r.cell === "C2" && r.kind === "expense") || refreshed.some((r) => r.cell === "C4"))
      throw Error("A repeated header with a year annotation kept its old expense mapping");
    const sparse = budgetOnly.replace(/<c r="(?:A2|C2|D2)"><v>[^<]*<\/v><\/c>/g, "")
      .replace('</row><row r="3">', '<c r="F2"><v>17</v></c></row><row r="3">');
    for (const xml of [sparse, sparse.replace('<c r="F2"><v>17</v></c>', textCell("F2", "15.07."))]) {
      const sparseRows = await b.historyPreview(
        new File([b.zipSync({ ...variant, [sheet]: b.strToU8(xml) })], "sparse-budget.xlsx"),
        "D1", "2025",
      );
      if (sparseRows.some((r) => /^[CD]\d+$/.test(r.cell)))
        throw Error("A sparse mixed row erased the budget headings");
    }
    // A workbook with a cashbook, a count sheet and a settlement sheet: only the
    // cashbook holds bookings; totals, balances and counts are no booking, an
    // empty opposite column is no row, and a formula's stored value is offered.
    const workbookXml = (sheets) =>
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets.map((name, i) => '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets></workbook>";
    const relsXml = (count) =>
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      Array.from({ length: count }, (_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join("") +
      "</Relationships>";
    const sheetXml = (rows) =>
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      rows.map((cells, i) => '<row r="' + (i + 1) + '">' + cells.join("") + "</row>").join("") + "</sheetData></worksheet>";
    const num = (ref, v) => '<c r="' + ref + '"><v>' + v + "</v></c>";
    const formulaCell = (ref, f, v) => '<c r="' + ref + '"><f>' + f + "</f><v>" + v + "</v></c>";
    const head = [textCell("A1", "Datum"), textCell("B1", "Beschreibung"), textCell("C1", "Einnahmen"), textCell("D1", "Ausgaben")];
    const mixed = {
      "xl/workbook.xml": b.strToU8(workbookXml(["Zählung", "Kassabuch", "Notizen"])),
      "xl/_rels/workbook.xml.rels": b.strToU8(relsXml(3)),
      "xl/worksheets/sheet1.xml": b.strToU8(sheetXml([
        [textCell("A1", "Schein"), textCell("B1", "Anzahl"), textCell("C1", "Betrag")],
        [textCell("A2", "50 €"), num("B2", 3), num("C2", 150)],
        [textCell("A3", "20 €"), num("B3", 2), num("C3", 40)],
        [textCell("A4", "0,50"), num("B4", 4), num("C4", 2)],
      ])),
      "xl/worksheets/sheet2.xml": b.strToU8(sheetXml([
        head,
        [textCell("A2", "01.05."), textCell("B2", "Practice sale"), num("C2", 12.5), '<c r="D2"/>'],
        [textCell("A3", "02.05."), textCell("B3", "Practice purchase"), '<c r="C3"/>', num("D3", 4)],
        [textCell("A4", "03.05."), textCell("B4", "Shared practice cost"), formulaCell("C4", "3*2.5", "7.5")],
        [textCell("A5", "31.05."), textCell("B5", "Kassastand"), num("C5", 16)],
        [textCell("B6", "Summe"), formulaCell("C6", "SUM(C2:C4)", "20")],
      ])),
      "xl/worksheets/sheet3.xml": b.strToU8(sheetXml([
        head,
        [textCell("A2", "04.05."), textCell("B2", "Practice note"), num("C2", 1)],
      ])),
    };
    const sheetsResult = await b.historyPreview(new File([b.zipSync(mixed)], "mixed.xlsx"), "D1", "2025");
    const doc = (x, styles, parts = {}) =>
      new File(
        [
          b.zipSync({
            ...parts,
            ...(styles ? { "word/styles.xml": b.strToU8('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + styles + '</w:styles>') } : {}),
            "word/document.xml": b.strToU8(
              '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
                x +
                "</w:body></w:document>",
            ),
          }),
        ],
        "uebung.docx",
      );
    const runs = await b.importTemplate(
      doc(
        "<w:p><w:r><w:t>{{organization.</w:t></w:r><w:r><w:t>name}}</w:t><w:br/><w:t>Second line</w:t><w:tab/><w:t>Value</w:t></w:r></w:p>",
      ),
    );
    for (const type of ["page", "column"]) {
      let error;
      try {
        await b.importTemplate(doc(`<w:p><w:r><w:t>Before</w:t><w:br w:type="${type}"/><w:t>After</w:t></w:r></w:p>`));
      } catch (cause) { error = cause; }
      if (error?.message !== "Unsupported Word break: " + type) throw Error("Expected rejection for " + type);
    }
    for (const value of ["", "true", "on", "1", "false", "off", "0"]) {
      const attribute = value ? ` w:val="${value}"` : "";
      const file = doc(`<w:p><w:pPr><w:pageBreakBefore${attribute}/></w:pPr><w:r><w:t>Receipt</w:t></w:r></w:p>`);
      let text, error;
      try { text = await b.importTemplate(file); } catch (cause) { error = cause; }
      if (["false", "off", "0"].includes(value)) {
        if (text !== "Receipt") throw Error("Disabled page break changed the imported paragraph");
      } else if (error?.message !== "Unsupported Word break: pageBreakBefore") throw Error("Expected paragraph break rejection");
    }
    const styles = '<w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:pageBreakBefore/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Receipt" w:default="1"><w:basedOn w:val="Base"/></w:style>';
    for (const [properties, blocked] of [
      ["", true], ['<w:pStyle w:val="Receipt"/>', true],
      ['<w:pStyle w:val="Receipt"/><w:pageBreakBefore w:val="0"/>', false],
    ]) {
      let text, error;
      try { text = await b.importTemplate(doc(`<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>Receipt</w:t></w:r></w:p>`, styles)); }
      catch (cause) { error = cause; }
      if (blocked ? error?.message !== "Unsupported Word break: pageBreakBefore" : text !== "Receipt") throw Error("Incorrect inherited paragraph break");
    }
    const alternate = doc('<w:p><w:r><w:t>Receipt</w:t></w:r></w:p>', null, {
      "word/_rels/document.xml.rels": b.strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="custom/layout.xml"/></Relationships>'),
      "word/custom/layout.xml": b.strToU8('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + styles + '</w:styles>'),
    });
    let alternateError;
    try { await b.importTemplate(alternate); } catch (error) { alternateError = error; }
    if (alternateError?.message !== "Text import requires styles in word/styles.xml.") throw Error("Alternate styles part was silently ignored");
    for (const [count, message] of [[1, "The Word styles part is missing."], [2, "The Word document declares multiple styles parts."]]) {
      const links = Array.from({length:count}, (_, i) => `<Relationship Id="r${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`).join("");
      const invalid = doc("<w:p><w:r><w:t>Test</w:t></w:r></w:p>", null, {
        "word/_rels/document.xml.rels": b.strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + links + '</Relationships>'),
      });
      let reason;
      try { await b.importTemplate(invalid); } catch (error) { reason = error.message; }
      if (reason !== message) throw Error("Expected styles relationship validation: " + message);
    }
    let rejected = false;
    try {
      await b.importTemplate(
        doc("<w:p><w:r><w:t>{{unbekannt}}</w:t></w:r></w:p>"),
      );
    } catch {
      rejected = true;
    }
    const evidence = await b.evidence(
      {
        synced: "test",
        device: "nur-test",
        ops: [],
        conflicts: [],
        pending: 1,
        closed: true,
        devices: [{ ID: "geraet-sued", Name: "Süd", Sealed: false }],
      },
      [
        ...rows,
        {
          ID: "fehlende-kopie",
          Kind: "original",
          Revision: 1,
          Data: { Date: "2026-07-15", Label: "Ausstehende Kopie" },
        },
      ],
      { "Review-report.pdf": new Blob(["TEST"]) },
    );
    const zip = b.unzipSync(new Uint8Array(await evidence.arrayBuffer()));
    return {
      journal, extraColumn,
      historical: d1.map((r) => [r.cell, r.date, r.amount, r.blocked]),
      allD8: d8.every((r) => r.blocked),
      comparison: [d1[1].calculatedCent, d1[1].differenceCent, d1[1].cached],
      sheets: sheetsResult.map((r) => [r.sheet, r.cell, r.kind, r.amount, r.blocked, !!r.noBooking, !!r.formula, r.key]),
      variant: alternative.map((r) => [
        r.cell,
        r.kind,
        r.amount,
        r.blocked,
        r.yearOrigin,
      ]),
      runs,
      rejected,
      manifest: JSON.parse(b.strFromU8(zip["manifest.json"])),
      report: !!zip["Review-report.pdf"],
    };
  });
  const expected = [
    305,
    'Übung; zwei "Gläser"',
    "2026-07-15",
    "Possible duplicate",
  ];
  assert.deepEqual(result.journal, [expected, expected]);
  assert.deepEqual(result.extraColumn, expected);
  assert.deepEqual(result.historical, [
    ["C2", "2025-07-15", 305, false],
    ["C3", "", 820, true],
  ]);
  assert.equal(result.allD8, true);
  assert.deepEqual(result.comparison, [305, 515, "8.2"]);
  assert.deepEqual(result.sheets, [
    // The count sheet holds no booking, the counted pieces included.
    ["Zählung", "B2", "", 300, true, true, false, "0-B2"],
    ["Zählung", "C2", "", 15000, true, true, false, "0-C2"],
    ["Zählung", "B3", "", 200, true, true, false, "0-B3"],
    ["Zählung", "C3", "", 4000, true, true, false, "0-C3"],
    ["Zählung", "B4", "", 400, true, true, false, "0-B4"],
    ["Zählung", "C4", "", 200, true, true, false, "0-C4"],
    // The cashbook: one row per booking, no row for the empty opposite column.
    ["Kassabuch", "C2", "income", 1250, false, false, false, "1-C2"],
    ["Kassabuch", "D3", "expense", 400, false, false, false, "1-D3"],
    ["Kassabuch", "C4", "income", 750, false, false, true, "1-C4"],
    ["Kassabuch", "C5", "", 1600, true, true, false, "1-C5"],
    ["Kassabuch", "C6", "", 2000, true, true, true, "1-C6"],
    ["Notizen", "C2", "income", 100, false, false, false, "2-C2"],
  ]);
  assert.deepEqual(result.variant, [
    ["C2", "expense", 0, false, "Excel date"],
    ["C3", "expense", null, true, "Check the date"],
    ["C4", "expense", 1250, true, "Check the date"],
  ]);
  assert.equal(result.runs, "{{organization.name}}\nSecond line\tValue");
  assert.ok(result.rejected && result.report);
  assert.equal(result.manifest.freigegeben, false);
  assert.equal(result.manifest.veranstaltungAbgeschlossen, true);
  assert.deepEqual(result.manifest.offeneGeraete, [
    { id: "geraet-sued", name: "Süd" },
  ]);
  assert.deepEqual(result.manifest.fehlendeDateien, [
    { id: "fehlende-kopie", format: "PDF" },
    { id: "fehlende-kopie", format: "DOCX" },
  ]);
  assert.ok(result.manifest.fehlendeBerichte.includes("Document-register.pdf"));
  console.log(
    "PASS: typed XLSX/quoted CSV roundtrip, duplicate review, manual source year, formula versus cached sum, blocked D8, split Word tokens and evidence package",
  );
} finally {
  await browser?.close();
  await new Promise((r) => server.close(r));
}
