import { Duplex, PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";
import { orientationOf } from "./photo.js";

// How a picture's unit square lies on an upright page, for each of the eight
// ways a camera notes that it was held: a PDF does not read that note.
const placed = [
  (w, h) => [w, 0, 0, h, 0, 0],
  (w, h) => [-w, 0, 0, h, w, 0],
  (w, h) => [-w, 0, 0, -h, w, h],
  (w, h) => [w, 0, 0, -h, 0, h],
  (w, h) => [0, -h, -w, 0, w, h],
  (w, h) => [0, -h, w, 0, 0, h],
  (w, h) => [0, h, w, 0, 0, 0],
  (w, h) => [0, h, -w, 0, w, 0],
];
const longSide = 841.89; // of an A4 page, in points

// One PDF of JPEG or PNG pictures, a page each in its shape, the pictures as
// they are. The same pictures give the same file: a save whose answer was lost
// goes out again with the same fingerprint.
export async function joinedPDF(pictures) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const bytes of pictures) {
    const image = await (bytes[0] === 0xff ? pdf.embedJpg(bytes) : pdf.embedPng(bytes));
    const held = orientationOf(bytes), sideways = held > 4;
    const across = sideways ? image.height : image.width, down = sideways ? image.width : image.height;
    const scale = longSide / Math.max(across, down), w = across * scale, h = down * scale;
    const page = pdf.addPage([w, h]);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(...placed[held - 1](w, h)),
      drawObject(page.node.newXObject("Image", image.ref)),
      popGraphicsState(),
    );
  }
  return pdf.save();
}

// Issued documents one after the other, each page as it was archived. Each is
// for somebody else, so a printer is asked not to print two on one sheet.
export async function joinedOriginals(files) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (const file of files) {
    const source = await PDFDocument.load(file, { updateMetadata: false });
    for (const page of await pdf.copyPages(source, source.getPageIndices())) pdf.addPage(page);
  }
  pdf.catalog.getOrCreateViewerPreferences().setDuplex(Duplex.Simplex);
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
