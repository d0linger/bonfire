import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { chromium } from "./english-browser.mjs";
import { build } from "esbuild";
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from "pdf-lib";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  Header,
  Footer,
  ImageRun,
} from "docx";
import { writeFile, mkdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") console.log("Browser:", m.text().slice(0, 280));
  });
  page.on("pageerror", (m) => console.log("Renderer:", m.message));
  const script = (
    await build({
      stdin: {
        contents: 'export {wordFiles} from "./web/word-profile.js"',
        resolveDir: process.cwd(),
      },
      format: "iife",
      globalName: "localWord",
      bundle: true,
      write: false,
    })
  ).outputFiles[0].text;
  await page.route("**/word-fixture.js", (r) =>
    r.fulfill({ contentType: "application/javascript", body: script }),
  );
  const url = process.env.BONFIRE_URL || "http://127.0.0.1:8137";
  await page.goto(url);
  await page.addScriptTag({ url: "/word-fixture.js" });
  const file = await Packer.toBuffer(
    new Document({
      sections: [
        {
          properties: { page: { size: { width: 11906, height: 16838 } } },
          headers: {
            default: new Header({ children: [new Paragraph("Übungskopf")] }),
          },
          footers: {
            default: new Footer({ children: [new Paragraph("Übungsfuß")] }),
          },
          children: [
            new Paragraph({
              children: [
                new ImageRun({
                  type: "png",
                  data: await readFile("dist/icon-32.png"),
                  transformation: { width: 32, height: 32 },
                }),
              ],
            }),
            new Paragraph({
              children: [new TextRun("{{organization."), new TextRun("name}}")],
            }),
            new Paragraph("Müller-".repeat(24) + "Schmidt"),
            new Table({
              rows: [
                new TableRow({
                  children: [
                    new TableCell({
                      children: [new Paragraph("{{donation.amount_cents}}")],
                    }),
                  ],
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  const rendered = await page.evaluate(async (encoded) => {
    const out = await window.localWord.wordFiles(encoded, {
      "organization.name": "Übungsorganisation Łukasz 東京",
      "donation.amount_cents": 305,
    });
    return { pdf: Array.from(new Uint8Array(await out.pdf.arrayBuffer())), docx: Array.from(new Uint8Array(await out.docx.arrayBuffer())) };
  }, file.toString("base64"));
  const xml = strFromU8(unzipSync(Uint8Array.from(rendered.docx))["word/document.xml"]);
  assert.ok(xml.includes("Übungsorganisation") && xml.includes("3,05") && !xml.includes("{{"));
  const bytes = rendered.pdf;
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), "%PDF-");
  const pdf = await PDFDocument.load(Uint8Array.from(bytes));
  const pageContents = pdf.getPage(0).node.Contents();
  const streams = pageContents instanceof PDFArray
    ? pageContents.asArray().map(ref => pdf.context.lookup(ref))
    : [pageContents];
  const content = streams.map(s => Buffer.from(decodePDFRawStream(s).decode()).toString("latin1")).join("\n");
  const fontMaps = new Map();
  for (const [name, ref] of pdf.getPage(0).node.normalizedEntries().Font.entries()) {
    const stream = pdf.context.lookup(ref).lookup(PDFName.of("ToUnicode"));
    const cmap = Buffer.from(decodePDFRawStream(stream).decode()).toString("ascii");
    const pairs = [...cmap.split("beginbfchar")[1].matchAll(/<([\da-f]{2})> <([\da-f]+)>/gi)];
    fontMaps.set(name.toString(), new Map(pairs.map(([, code, value]) =>
      [code, Buffer.from(value, "hex").swap16().toString("utf16le")])));
  }
  const letters = [];
  let font;
  for (const line of content.split("\n")) {
    if (line.endsWith(" 1 Tf")) font = fontMaps.get(line.split(" ")[0]);
    const placement = line.match(/^[-.\d ]+ ([-.\d]+) Tm <([\da-f]{2})> Tj$/i);
    if (placement) letters.push({ char: font.get(placement[2]), y: Number(placement[1]) });
  }
  const text = letters.map(l => l.char).join("");
  assert.match(text, /Übungskopf.*Übungsorganisation Łukasz 東京.*3,05.*Übungsfuß/s);
  const wrapped = "Müller-".repeat(24) + "Schmidt";
  const start = text.indexOf(wrapped);
  assert.ok(start >= 0);
  assert.ok(new Set(letters.slice(start, start + wrapped.length).map(l => l.y)).size >= 2,
    "Wrapped text must follow the actual rendered lines");
  assert.match(content, /3 Tr/, "Selectable text must preserve the rendered layout");
  // The picture stands once, in its own size: the coloured part of the page is
  // as large as that of the 32-pixel picture, at the scale the page is drawn in.
  const coloured = (pixels, width, height) => {
    assert.equal(pixels.length, width * height * 3);
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i += 3)
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) - Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 60) {
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
    return [right - left + 1, bottom - top + 1];
  };
  const images = pdf.getPage(0).node.normalizedEntries().XObject.entries().map(([, ref]) => pdf.context.lookup(ref));
  assert.equal(images.length, 1);
  const size = (name) => images[0].dict.lookup(PDFName.of(name)).asNumber();
  const drawn = coloured(decodePDFRawStream(images[0]).decode(), size("Width"), size("Height"));
  const icon = await sharp("dist/icon-32.png").flatten({ background: "#ffffff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const wanted = coloured(icon.data, icon.info.width, icon.info.height).map((n) => (n * 32 * size("Width")) / 794 / icon.info.width);
  assert.ok(wanted.every((n) => n > 5) && drawn.every((n, i) => Math.abs(n - wanted[i]) <= 4),
    "The picture is drawn " + drawn.join(" × ") + " pixels large instead of " + wanted.map(Math.round).join(" × "));
  await mkdir("test-results/exports", { recursive: true });
  await writeFile("test-results/exports/Word-Pruefung.pdf", Buffer.from(bytes));
  const parts = unzipSync(file);
  const body = strFromU8(parts["word/document.xml"]);
  const shape = '<w:p><w:r><w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml" style="width:72px;height:36px" fillcolor="red"/></w:pict></w:r></w:p>';
  parts["word/document.xml"] = strToU8(body.replace("<w:sectPr", shape + "<w:sectPr"));
  await page.goto(new URL("/word-renderer.html", url).href);
  await page.evaluate((docx) => {
    // Keep the embedded image pending beyond the first frame, like a large Word document.
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      requestAnimationFrame(() => requestAnimationFrame(() => read.call(this, blob)));
    };
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin || event.source !== window) return;
      if (event.data.id === "vml-test" && !event.data.docx) {
        document.documentElement.dataset.preview = event.data.error || String(event.data.pages);
      }
    });
    window.postMessage({ id: "vml-test", mode: "preview", docx: Uint8Array.from(docx) }, location.origin);
  }, [...zipSync(parts)]);
  await page.locator("html[data-preview]").waitFor({ state: "attached" });
  assert.equal(await page.locator("html").getAttribute("data-preview"), "1");
  const graphic = page.locator("#pages section.docx svg").filter({ has: page.locator("rect") });
  assert.equal(await graphic.getAttribute("width"), "72");
  assert.equal(await graphic.getAttribute("height"), "36");
  console.log("PASS: local Word rendering under application CSP");
} finally {
  await browser.close();
}
