// PDFs as receipts arrive, for the viewer's test. Every page here is invented:
// a scan has two black blocks on white. The scans hold the picture as
// a fax, as JBIG2 and as JPEG 2000, which a browser cannot decode itself.
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";

export const scanWidth = 320, scanHeight = 452;
const scans = {
  fax: "//////8lIZIMv////////////////////////8f/////+SkMkTx////8lIZInj////5KQyRPH////yUhkieP////kpDJE8f////JSGSJ4////+SkMkTx///////////yvMDwY////////////////////j/////ABABA",
  jbig2: "AAAAADAAAQAAABMAAAFAAAABxAAAAAAAAAAAAAAAAAAAASYAAQAAAI0AAAFAAAABxAAAAAAAAAAAAAH//////yUhkgy/////////////////////////x//////5KQyRPH////yUhkieP////kpDJE8f////JSGSJ4////+SkMkTx////8lIZInj////5KQyRPH///////////K8wPBj///////////////////+P////8AEAEA=",
  jpeg2000: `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`,
};
const filters = { fax: "CCITTFaxDecode", jbig2: "JBIG2Decode", jpeg2000: "JPXDecode" };

// A page for each line, in Helvetica: a font a PDF may name without carrying it.
export async function typedPdf(lines) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of lines) doc.addPage([595, 842]).drawText(line, { x: 60, y: 740, size: 28, font });
  return Buffer.from(await doc.save());
}
// A page for each scan named; "damaged" is one whose picture breaks off, and
// "tiles" fills an area with that picture instead of painting it.
export async function scannedPdf(...kinds) {
  const doc = await PDFDocument.create();
  for (const named of kinds) {
    const broken = named === "damaged" || named === "tiles", kind = broken ? "jpeg2000" : named, data = Buffer.from(scans[kind], "base64");
    const picture = doc.context.stream(broken ? data.subarray(0, 150) : data, {
      Type: "XObject", Subtype: "Image", Width: scanWidth, Height: scanHeight,
      BitsPerComponent: kind === "jpeg2000" ? 8 : 1, ColorSpace: "DeviceGray", Filter: filters[kind],
      ...(kind === "fax" ? { DecodeParms: { K: -1, Columns: scanWidth, Rows: scanHeight } } : {}),
    });
    const page = doc.addPage([scanWidth, scanHeight]);
    const Scan = doc.context.register(picture);
    page.node.setXObject(PDFName.of("Scan"), Scan);
    const paint = (width, height) => "q " + width + " 0 0 " + height + " 0 0 cm /Scan Do Q";
    let drawn = paint(scanWidth, scanHeight);
    if (named === "tiles") {
      const tile = doc.context.stream(paint(60, 80), { Type: "Pattern", PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 60, 80], XStep: 60, YStep: 80, Resources: { XObject: { Scan } } });
      page.node.Resources().set(PDFName.of("Pattern"), doc.context.obj({ Tile: doc.context.register(tile) }));
      drawn = "/Pattern cs /Tile scn 0 200 90 90 re f";
    }
    page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.stream(drawn)));
  }
  return Buffer.from(await doc.save());
}
// One that opens with a password only.
export async function lockedPdf() {
  const doc = await PDFDocument.create();
  doc.addPage();
  const word = PDFString.of("0123456789abcdef0123456789abcdef");
  doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: "Standard", V: 1, R: 2, P: -4, O: word, U: word }));
  doc.context.trailerInfo.ID = doc.context.obj([word, word]);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
