import { PDFDocument, StandardFonts } from "pdf-lib";
const fields = [
  "Spendenbetrag",
  "Belegnummer",
  "Genaue Anschrift der Feuerwehr",
  "Name und Anschrift des Spenders",
  "Geburtsdatum des Spenders",
  "Ort un Datum der Ausstellung",
];
// The PDF form field names above are part of the published source form.
const fieldLabels = ["Donation amount", "Receipt number", "Fire brigade address", "Donor name and address", "Donor date of birth", "Place and date of issue"];
const boxes = [
  [64.958, 26.426, 97.973, 33.742],
  [112.295, 26.426, 142.86, 33.742],
  [5.005, 40.68, 143.021, 47.996],
  [5.004, 56.244, 143.02, 63.56],
  [4.951, 70.94, 51.703, 78.256],
  [5.057, 82.547, 69.594, 88.266],
];
export async function background(file) {
  if (file.size > 3 << 20) throw Error("Choose an LFK form of up to 3 MiB.");
  const source = await PDFDocument.load(await file.arrayBuffer());
  const pages = source.getPages();
  if (
    pages.length !== 1 ||
    Math.abs(pages[0].getWidth() - 419.528) > 0.5 ||
    Math.abs(pages[0].getHeight() - 297.638) > 0.5
  )
    throw Error("Choose the single-page A6 source form.");
  for (const [i, name] of fields.entries()) {
    try {
      source.getForm().getTextField(name);
    } catch (cause) {
      throw Error("Missing or invalid LFK form field: " + fieldLabels[i], { cause });
    }
  }
  // Import only static page content. The new document has no form values, actions or annotations.
  const output = await PDFDocument.create();
  const page = await output.embedPage(pages[0]);
  output.addPage([page.width, page.height]).drawPage(page);
  return new Blob([await output.save()], { type: "application/pdf" });
}
export async function fillBackground(encoded, values) {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  // Copy only the stored form's static page, as background() does on upload:
  // actions, scripts and annotations of the stored file never reach a receipt.
  const source = await PDFDocument.load(bytes);
  const output = await PDFDocument.create();
  const form = await output.embedPage(source.getPages()[0]);
  const page = output.addPage([form.width, form.height]),
    font = await output.embedFont(StandardFonts.Helvetica);
  page.drawPage(form);
  const unit = 72 / 25.4;
  for (const [i, value] of values.entries()) {
    const [x, t, right, bottom] = boxes[i];
    // A field may offer shorter wordings after its first: the first that fits is printed.
    const choices = (Array.isArray(value) ? value : [value]).map((v) => String(v ?? "").replace(/[\r\n]+/g, ", "));
    // A wording the font cannot print, or too long, gives way to the next;
    // the last one says why it cannot be printed.
    const text = choices.find((choice, n) => {
      const last = n === choices.length - 1;
      let width;
      try {
        width = font.widthOfTextAtSize(choice, 10);
      } catch (cause) {
        if (last) throw Error("The receipt font cannot print a character in field " + fieldLabels[i], { cause });
        return false;
      }
      if (width <= (right - x) * unit - 3) return true;
      if (last) throw Error("Text does not fit the LFK field: " + fieldLabels[i]);
      return false;
    });
    page.drawText(text, {
      x: x * unit + 1.5,
      y: page.getHeight() - ((t + bottom) * unit) / 2 - 3,
      size: 10,
      font,
    });
  }
  return new Blob([await output.save()], { type: "application/pdf" });
}
