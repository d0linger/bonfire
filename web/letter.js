// Sponsorship invoices, cash receipts and donation confirmations in the fire
// brigade's own letter layout, as measured from its Word originals: A4 with
// 25 mm margins (20 mm at the bottom), the logo at the top, 14 pt text with
// 11 pt tax and closing texts, and the table with its grey head and total.
// The standard face is Carlito, which has Calibri's widths, so the PDF and the
// Word file in Calibri break their lines after the same words.
import { jsPDF } from "jspdf";
import { standardFontText } from "./pdf-text.js";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HorizontalPositionAlign,
  HorizontalPositionRelativeFrom,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  TextWrappingSide,
  TextWrappingType,
  VerticalPositionRelativeFrom,
  WidthType,
} from "docx";
import { lineCents } from "./positions.js";
import { letterErrors } from "./letter-errors.js";
import { epcPayload, epcPNG } from "./epc.js";

const months = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
// "2026-07-03" reads "03. Juli 2026", as in the originals.
export function germanDate(iso) {
  const [year, month, day] = String(iso || "").split("-");
  const name = months[Number(month) - 1];
  return name && day ? day.padStart(2, "0") + ". " + name + " " + year : String(iso || "");
}
// Cents as the originals write amounts: "EUR 1.234,50".
export function euro(cents) {
  const value = Math.round(Number(cents) || 0),
    whole = Math.trunc(Math.abs(value) / 100);
  return (
    "EUR " +
    (value < 0 ? "-" : "") +
    String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ".") +
    "," +
    String(Math.abs(value) % 100).padStart(2, "0")
  );
}
// The mark beside the heading of an issued letter.
export const numberMark = (number) => "Nr. " + number;
const quantity = (milli) => String((Number(milli) || 0) / 1000).replace(".", ",") + " x";

// What a letter says, in the order of the originals. s is the document's
// snapshot: its date, number, heading, template text (note) and template
// footer, which replaces the organization's closing line.
export function letterTables(index, s, rows, subject, opts = {}) {
  const row = rows.find((r) => r.ID === subject),
    v = row?.Data || {};
  const org = rows.find((r) => r.Kind === "organization")?.Data,
    f = org?.Fields || {};
  const parent = index === 1 ? rows.find((r) => r.ID === v.Reference) : row;
  const bill = parent?.Data || {};
  const recipient =
    index === 12
      ? opts.recipient || v.Contact || rows.find((p) => p.ID === v.Reference)?.Data.Contact
      : bill.Contact || v.Contact;
  const contact = rows.find((r) => r.Kind === "contact" && r.ID === recipient)?.Data;
  const amount = (index === 12 ? v.Amount : bill.Amount) ?? 0;
  const paid = rows
    .filter((r) => r.Kind === "payment" && parent && r.Data.Reference === parent.ID)
    .reduce((n, r) => n + r.Data.Amount, 0);
  // A payment reminder names the invoice it is about and what came in since.
  const invoiceNamed =
    "Rechnung " + (opts.invoice?.number ? "Nr. " + opts.invoice.number + " " : "") + "vom " + germanDate(opts.invoice?.date);
  const items =
    index === 12
      ? [["1 x", v.Label || "Spende", euro(amount)]]
      : index === 13
        ? [["1 x", invoiceNamed, euro(amount)], ...(paid ? [["", "Bereits bezahlt", euro(-paid)]] : [])]
        : (bill.Lines?.length
          ? bill.Lines
          : [{ Description: bill.Label || v.Label, UnitCents: amount, QuantityMilli: 1000 }]
        ).map((l) => [
          quantity(l.QuantityMilli),
          // Several of a kind name their unit price, as an invoice lists it.
          (l.Description || "") + (bill.Lines?.length && l.QuantityMilli !== 1000 ? " · je " + euro(l.UnitCents) : ""),
          euro(lineCents(l)),
        ]);
  // A claim in the cashbook may name the event it belongs to.
  const event = opts.general ? String(bill.Fields?.event || "").trim() : opts.workspaceName || "";
  // An outgoing invoice for goods or services is no thanks for support.
  const invoice = index !== 12 && bill.Fields?.claimType === "invoice";
  const intro =
    s.note ||
    (index === 13
      ? "Bei der Durchsicht unserer Unterlagen haben wir festgestellt, dass folgende Rechnung" +
        (event ? " (Veranstaltung „" + event + "“)" : "") +
        (paid ? " noch nicht vollständig beglichen ist:" : " noch offen ist:")
      : index === 12
      ? "Wir bedanken uns für die großzügige Spende" +
        (event ? " für unsere Veranstaltung „" + event + "“:" : ":")
      : invoice
        ? "Wir stellen Ihnen folgende Leistungen in Rechnung" + (event ? " (Veranstaltung „" + event + "“):" : ":")
        : "Wir bedanken uns für die großzügige Unterstützung" +
          (event ? " unserer Veranstaltung „" + event + "“:" : ":"));
  // Each closing paragraph follows as many empty lines as its gap says.
  const closing = [];
  // How the money came: in cash, by transfer, or otherwise.
  const received =
    v.Method === "Bar" ? "bar erhalten." : v.Method === "Überweisung" ? "per Überweisung erhalten." : "erhalten.";
  if (index === 1)
    closing.push({
      gap: 1,
      text:
        v.Amount === amount
          ? v.Date && v.Date !== s.date
            ? "Betrag am " + germanDate(v.Date) + " " + received
            : "Betrag " + received
          : "Teilbetrag von " + euro(v.Amount) + " am " + germanDate(v.Date) + " " + received,
    });
  // Which wallet took the money is an internal detail, not for the customer.
  if (index === 1 && amount > paid)
    closing.push({ gap: 0, text: "Offener Betrag: " + euro(amount - paid) });
  if (index === 12 && v.Date && v.Date !== s.date)
    closing.push({ gap: 1, text: "Spende erhalten am " + germanDate(v.Date) + "." });
  if (index !== 12 && index !== 13 && bill.Fields?.service)
    closing.push({ gap: 1, text: "Leistungszeitraum: " + bill.Fields.service });
  // The brigade's donation confirmation states the same VAT position as its
  // invoices. The approved donation text is the tax-deduction wording of the
  // LFK receipt, which this confirmation is not.
  if (f.legal && index !== 13) closing.push({ gap: closing.length ? 1 : 2, text: f.legal, size: 11, align: "justify" });
  if ((index === 0 || index === 13) && amount > paid) {
    closing.push({
      gap: 2,
      align: "justify",
      text:
        index === 13
          ? "Wir ersuchen Sie, den offenen Betrag von " + euro(amount - paid) + " auf unser Konto zu überweisen:"
          : paid > 0
          ? "Bereits bezahlt: " +
            euro(paid) +
            ". Wir ersuchen um Überweisung des offenen Betrages von " +
            euro(amount - paid) +
            " auf unser Konto:"
          : "Wir ersuchen um Überweisung des Betrages auf unser Konto:",
    });
    // The same transfer as a code a banking app scans, where the account
    // passes its check. The snapshot keeps the text, so a reprint draws the
    // same code and an original issued before it stays without one.
    const epc = epcPayload({
      name: f.holder || org?.Label,
      iban: f.IBAN,
      cents: amount - paid,
      reference: s.context?.["payment.reference"],
    });
    [
      f.holder && { text: f.holder },
      f.bank && { text: f.bank },
      // As in the originals: the label bold, the number plain.
      f.IBAN && { runs: [{ text: "IBAN", bold: true }, { text: ": " + f.IBAN }] },
      // Without bank details the request stays, with a mark where they belong.
      !f.IBAN && { text: "[Bankverbindung fehlt: im Organisationsprofil ergänzen]" },
      s.context?.["payment.reference"] && { text: "Verwendungszweck: " + s.context["payment.reference"] },
      index === 13
        ? opts.due && { text: "Zahlbar bis " + germanDate(opts.due) }
        : bill.Fields?.due && { text: "Zahlbar bis " + germanDate(bill.Fields.due) },
    ]
      .filter(Boolean)
      .forEach((line, i) => closing.push({ gap: i ? 0 : 1, ...line, ...(epc && !i ? { epc } : {}) }));
    if (index === 13)
      closing.push({
        gap: 1,
        align: "justify",
        text: "Sollten Sie den Betrag inzwischen überwiesen haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.",
      });
  } else if (index === 0) closing.push({ gap: 2, text: "Betrag dankend erhalten." });
  return {
    letterhead: true,
    // Where the closing line ends: at the foot of the page, and in the cash
    // receipt's original two lines higher.
    closingEnd: index === 1 ? 262.9 : 274.6,
    // The template's own logo, otherwise the organization's.
    logo: opts.logo || org?.File || "",
    // Without a logo, the brigade's name and address head the letter instead.
    sender: opts.logo || org?.File
      ? []
      : [org?.Label || "", ...String(org?.Address || "").split(/\r?\n/)].filter((line) => line.trim()),
    address: [
      contact?.Label || "Empfänger offen",
      ...(contact?.Address || "Adresse offen").split(/\r?\n/),
    ].filter((line) => line.trim()),
    placeDate: [f.place, germanDate(s.date)].filter(Boolean).join(", "),
    mark: s.number ? numberMark(s.number) : "Entwurf",
    intro,
    items,
    total: euro(index === 13 ? amount - paid : amount),
    totalLabel: index === 13 ? "Offener Betrag" : "Gesamt",
    closing,
    after: [],
    // The purpose of the proceeds belongs to support, not to an invoice.
    purpose: s.footer || (invoice || index === 13 ? "" : f.purpose || ""),
  };
}

export const PT = 25.4 / 72;
export const page = { width: 210, height: 297, left: 25, top: 25, bottom: 20 };
export const measure = 160; // the width between the margins
const logoBox = { x: 41.81, width: 120.12, height: 37.78 };
const columns = [29.09, 93.26, 37.5];
// Measured in the originals: the table's left border, the cell margin of 108
// twips, the 0.5 pt borders, how much a row is taller than its text and how
// far its text sits below the top border, and the space a table leaves below.
const grid = { left: 25.07, padding: 1.905, rule: 0.176, row: 0.19, drop: 0.25, after: 0.2 };
// Line height and baseline as Word sets them: the font's Windows ascent and
// descent, in units of the font size.
const faces = {
  carlito: { pdf: "Carlito", word: "Calibri", line: 1.2207, ascent: 0.952 },
  helvetica: { pdf: "helvetica", word: "Arial", line: 1.149, ascent: 0.905 },
  times: { pdf: "times", word: "Times New Roman", line: 1.149, ascent: 0.891 },
  courier: { pdf: "courier", word: "Courier New", line: 1.133, ascent: 0.833 },
};
export const twips = (mm) => Math.round((mm * 1440) / 25.4);
const pixels = (mm) => Math.round((mm * 96) / 25.4);
const alignment = {
  left: AlignmentType.LEFT,
  right: AlignmentType.RIGHT,
  center: AlignmentType.CENTER,
  justify: AlignmentType.JUSTIFIED,
};
export function pngSize(data) {
  const head = atob(String(data).slice(0, 44));
  const number = (at) =>
    ((head.charCodeAt(at) << 24) |
      (head.charCodeAt(at + 1) << 16) |
      (head.charCodeAt(at + 2) << 8) |
      head.charCodeAt(at + 3)) >>>
    0;
  return head.slice(1, 4) === "PNG" ? [number(16), number(20)] : [0, 0];
}

// The face a letter is set in. Any other value, such as one stored by an
// older template, means Carlito.
export const letterFace = (font) => (Object.hasOwn(faces, font) ? font : "carlito");
// A new letter document in its face. fonts holds Carlito's regular and bold
// files in base64, needed only when the letter is set in it.
export function letterDocument(font, fonts) {
  const face = faces[letterFace(font)];
  const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
  if (face === faces.carlito) {
    if (!fonts) throw letterErrors.typeface();
    addCarlito(pdf, fonts);
  }
  return { pdf, face };
}
// Carlito, metrically the Calibri of the originals, in a PDF of any profile.
export function addCarlito(pdf, fonts) {
  pdf.addFileToVFS("Carlito-Regular.ttf", fonts.regular);
  pdf.addFont("Carlito-Regular.ttf", "Carlito", "normal");
  pdf.addFileToVFS("Carlito-Bold.ttf", fonts.bold);
  pdf.addFont("Carlito-Bold.ttf", "Carlito", "bold");
}
// The heading shares its line with the number mark, 14 pt bold beside 11 pt.
function headingRoom(pdf, face, title, mark) {
  pdf.setFont(face.pdf, "normal");
  pdf.setFontSize(11);
  const width = pdf.getTextWidth(mark);
  pdf.setFont(face.pdf, "bold");
  pdf.setFontSize(14);
  return pdf.getTextWidth(title) + width + 4 <= measure;
}
// Whether a heading fits beside a number mark, checked before a template
// with that heading is approved.
export function headingFits(title, mark, font, fonts) {
  const { pdf, face } = letterDocument(font, fonts);
  return headingRoom(pdf, face, title, mark);
}

// The logo at the top margin or, without one, the brigade's name and address in
// its place, centred. Either way the recipient stays where an envelope or a
// fold expects it. Gives the paragraphs for Word and where the letter goes on.
export function letterhead(pdf, face, spec) {
  const word = [];
  if (spec.logo) {
    const [w, h] = pngSize(spec.logo);
    if (!w || !h) throw letterErrors.logo();
    const scale = Math.min(logoBox.width / w, logoBox.height / h);
    const width = w * scale,
      tall = h * scale,
      x = logoBox.x + (logoBox.width - width) / 2;
    pdf.addImage("data:image/png;base64," + spec.logo, "PNG", x, page.top, width, tall, undefined, "FAST");
    word.push(
      new Paragraph({
        style: "Logo",
        indent: { left: twips(x - page.left) },
        spacing: { after: twips(logoBox.height - tall) },
        children: [
          new ImageRun({
            type: "png",
            data: Uint8Array.from(atob(spec.logo), (c) => c.charCodeAt(0)),
            transformation: { width: pixels(width), height: pixels(tall) },
          }),
        ],
      }),
    );
  } else if (spec.sender?.length) {
    // The name in 14 pt bold, the address below it in 11 pt.
    const use = (size) => {
      pdf.setFont(face.pdf, size === 14 ? "bold" : "normal");
      pdf.setFontSize(size);
    };
    const height = (size) => size * face.line * PT;
    const lines = spec.sender.flatMap((text, i) => {
      const size = i ? 11 : 14;
      use(size);
      return pdf.splitTextToSize(text, measure).map((line) => ({ line, size }));
    });
    const used = lines.reduce((n, l) => n + height(l.size), 0);
    if (used > logoBox.height) throw letterErrors.sender();
    let top = page.top;
    lines.forEach(({ line, size }, i) => {
      use(size);
      pdf.text(line, page.left + measure / 2, top + size * face.ascent * PT, { align: "center" });
      top += height(size);
      word.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {
            line: twips(height(size)),
            lineRule: LineRuleType.EXACT,
            after: i === lines.length - 1 ? twips(logoBox.height - used) : 0,
          },
          children: [new TextRun({ text: line, size: size * 2, bold: size === 14 })],
        }),
      );
    });
  } else word.push(new Paragraph({ spacing: { line: twips(logoBox.height), lineRule: LineRuleType.EXACT } }));
  // The logo's line ends a little below the picture, in Word as in the originals.
  return { word, y: page.top + logoBox.height + 0.1 };
}
// The styles and the paper of a letter's Word file.
export const letterStyles = (face, size) => ({
  default: {
    document: {
      run: { font: face.word, size: size * 2 },
      paragraph: { spacing: { before: 0, after: 0, line: 240, lineRule: LineRuleType.AUTO } },
    },
  },
  paragraphStyles: [{ id: "Logo", name: "Logo", basedOn: "Normal", run: { size: 2 } }],
});
export const letterPaper = {
  size: { width: twips(page.width), height: twips(page.height) },
  margin: {
    top: twips(page.top),
    right: twips(page.left),
    bottom: twips(page.bottom),
    left: twips(page.left),
    header: 708,
    footer: 708,
  },
};
// Pages are counted where a letter has several.
export const pageCounts = (total) =>
  new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: ["Seite ", PageNumber.CURRENT, " von ", total], size: 18 })],
      }),
    ],
  });

export async function renderLetter(s, fonts) {
  const spec = s.tables,
    { pdf, face } = letterDocument(s.font, fonts);
  pdf.setProperties({ title: s.title || "" });
  const word = [];
  const limit = page.height - page.bottom;
  const height = (size) => size * face.line * PT;
  const baseline = (size) => size * face.ascent * PT;
  const use = (size, bold = false) => {
    pdf.setFont(face.pdf, bold ? "bold" : "normal");
    pdf.setFontSize(size);
  };
  const run = (text, size, bold = false) => new TextRun({ text: String(text), size: size * 2, bold });
  // Word sets the last line of a paragraph at least as high as its paragraph
  // mark. The mark takes the paragraph's size, so every line of the Word file is
  // as high as the PDF sets it, an empty one too.
  const mark = (size) => ({ size: size * 2 });
  let y = page.top;
  const room = (needed) => {
    if (y + needed > limit + 0.01) {
      pdf.addPage();
      y = page.top;
    }
  };
  function blank(count) {
    for (let i = 0; i < count; i++) {
      room(height(14));
      y += height(14);
      word.push(new Paragraph({}));
    }
  }
  // Word stretches every line of a justified paragraph but its last.
  function justified(line, top) {
    const words = line.split(" ").filter(Boolean);
    const widths = words.map((w) => pdf.getTextWidth(w));
    const space = (measure - widths.reduce((a, b) => a + b, 0)) / Math.max(1, words.length - 1);
    let x = page.left;
    words.forEach((w, i) => {
      pdf.text(w, x, top);
      x += widths[i] + space;
    });
  }
  function paragraph({ text = "", runs, size = 14, bold = false, align = "left" }, extra = []) {
    if (runs) {
      room(height(size));
      let x = page.left;
      for (const part of runs) {
        use(size, part.bold);
        pdf.text(part.text, x, y + baseline(size));
        x += pdf.getTextWidth(part.text);
      }
      if (x > page.left + measure + 0.5) throw letterErrors.wide();
      y += height(size);
      word.push(new Paragraph({ run: mark(size), children: [...extra, ...runs.map((part) => run(part.text, size, part.bold))] }));
      return;
    }
    // A line break in the text starts a paragraph of its own, in both files.
    for (const [index, part] of String(text).split(/\r?\n/).entries()) {
      use(size, bold);
      const lines = part ? pdf.splitTextToSize(part, measure) : [""];
      lines.forEach((line, i) => {
        room(height(size));
        const top = y + baseline(size);
        if (align === "right") pdf.text(line, page.left + measure, top, { align: "right" });
        else if (align === "center") pdf.text(line, page.left + measure / 2, top, { align: "center" });
        else if (align === "justify" && i < lines.length - 1) justified(line, top);
        else pdf.text(line, page.left, top);
        y += height(size);
      });
      word.push(
        new Paragraph({
          alignment: alignment[align],
          run: mark(size),
          children: [...(index ? [] : extra), ...(part ? [run(part, size, bold)] : [])],
        }),
      );
    }
  }
  // The payment code stands at the right margin beside the bank details it
  // repeats, 30 mm wide with its white margin. Lines too wide to leave it room
  // put it below them at the left instead.
  const codeSide = 30;
  const codeImage = (png, floating) =>
    new ImageRun({
      type: "png",
      data: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)),
      transformation: { width: pixels(codeSide), height: pixels(codeSide) },
      ...(floating
        ? {
            floating: {
              horizontalPosition: { relative: HorizontalPositionRelativeFrom.MARGIN, align: HorizontalPositionAlign.RIGHT },
              verticalPosition: { relative: VerticalPositionRelativeFrom.PARAGRAPH, offset: 0 },
              wrap: { type: TextWrappingType.SQUARE, side: TextWrappingSide.LEFT },
            },
          }
        : {}),
    });
  function lineWidth({ text = "", runs, size = 14, bold = false }) {
    if (runs)
      return runs.reduce((n, part) => {
        use(size, part.bold);
        return n + pdf.getTextWidth(part.text);
      }, 0);
    use(size, bold);
    return Math.max(...String(text).split(/\r?\n/).map((part) => pdf.getTextWidth(part)));
  }
  function heading() {
    if (!headingRoom(pdf, face, s.title, spec.mark)) throw letterErrors.heading();
    use(14, true);
    room(height(14));
    pdf.text(s.title, page.left, y + baseline(14));
    use(11);
    pdf.text(spec.mark, page.left + measure, y + baseline(14), { align: "right" });
    y += height(14);
    word.push(
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: twips(measure) }],
        children: [run(s.title, 14, true), new TextRun({ children: [new Tab(), spec.mark], size: 22 })],
      }),
    );
  }
  function table() {
    const header = { bold: true, fill: true, cells: [["Anzahl", 1, "center"], ["Art", 1, "center"], ["Betrag", 1, "center"]] };
    const body = spec.items.map((cells) => ({ cells: [[cells[0], 1, "center"], [cells[1], 1, "left"], [cells[2], 1, "center"]] }));
    const total = { bold: true, fill: true, cells: [[spec.totalLabel || "Gesamt", 2, "center"], [spec.total, 1, "center"]] };
    function lay(r) {
      let column = 0;
      const boxes = r.cells.map(([text, span, align]) => {
        const width = columns.slice(column, column + span).reduce((a, b) => a + b, 0);
        column += span;
        use(14, r.bold);
        return { text: String(text), span, align, width, lines: pdf.splitTextToSize(String(text), width - 2 * grid.padding) };
      });
      const tall = Math.max(...boxes.map((b) => b.lines.length)) * height(14) + grid.row;
      if (tall > limit - page.top - height(14) - grid.row) throw letterErrors.row();
      return { boxes, tall };
    }
    function put(r, laid) {
      let x = grid.left;
      for (const b of laid.boxes) {
        if (r.fill) {
          pdf.setFillColor(208, 206, 206);
          pdf.rect(x, y, b.width, laid.tall, "F");
        }
        use(14, r.bold);
        b.lines.forEach((line, i) => {
          const top = y + grid.drop + i * height(14) + baseline(14);
          if (b.align === "center") pdf.text(line, x + b.width / 2, top, { align: "center" });
          else pdf.text(line, x + grid.padding, top);
        });
        pdf.setDrawColor(0);
        pdf.setLineWidth(grid.rule);
        pdf.rect(x, y, b.width, laid.tall, "S");
        x += b.width;
      }
      y += laid.tall;
    }
    const head = lay(header);
    const laid = [...body, total].map((r) => [r, lay(r)]);
    // The head stays with the first row, and comes again on a following page.
    room(head.tall + laid[0][1].tall);
    const top = y;
    put(header, head);
    for (const [r, l] of laid) {
      if (y + l.tall > limit + 0.01) {
        pdf.addPage();
        y = page.top;
        put(header, head);
      }
      put(r, l);
    }
    y += grid.after;
    const border = { style: BorderStyle.SINGLE, size: 4, color: "000000" };
    const borders = { top: border, bottom: border, left: border, right: border };
    const cells = (r) => {
      let column = 0;
      return r.cells.map(([text, span, align]) => {
        const width = columns.slice(column, column + span).reduce((a, b) => a + b, 0);
        column += span;
        return new TableCell({
          width: { size: twips(width), type: WidthType.DXA },
          ...(span > 1 ? { columnSpan: span } : {}),
          borders,
          ...(r.fill ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: "D0CECE" } } : {}),
          children: [new Paragraph({ alignment: alignment[align], children: [run(text, 14, r.bold)] })],
        });
      });
    };
    word.push(
      new Table({
        layout: TableLayoutType.FIXED,
        width: { size: columns.map(twips).reduce((a, b) => a + b, 0), type: WidthType.DXA },
        columnWidths: columns.map(twips),
        indent: { size: 0, type: WidthType.DXA },
        margins: { top: 0, bottom: 0, left: 108, right: 108 },
        borders: { ...borders, insideHorizontal: border, insideVertical: border },
        rows: [
          new TableRow({ tableHeader: true, cantSplit: true, children: cells(header) }),
          ...[...body, total].map((r) => new TableRow({ cantSplit: true, children: cells(r) })),
        ],
      }),
    );
    return top;
  }

  const head = letterhead(pdf, face, spec);
  word.push(...head.word);
  y = head.y;
  blank(2);
  use(14);
  if (spec.address.flatMap((line) => pdf.splitTextToSize(line, measure)).length > 7)
    throw letterErrors.address();
  for (const line of spec.address) paragraph({ text: line });
  paragraph({ text: spec.placeDate, align: "right" });
  blank(2);
  heading();
  blank(2);
  paragraph({ text: spec.intro, align: "justify" });
  blank(1);
  const tableTop = table();
  // The code goes with the first bank line; its group ends at the next gap.
  let code = null;
  for (const [index, block] of spec.closing.entries()) {
    blank(block.gap);
    let extra = [];
    if (block.epc) {
      let last = index;
      while (spec.closing[last + 1] && !spec.closing[last + 1].gap) last++;
      const beside = spec.closing.slice(index, last + 1).every((line) => lineWidth(line) <= measure - codeSide - 3);
      code = { png: epcPNG(block.epc), last, beside };
      if (beside) {
        // The lines beside the code stay on its page: each is one line wide.
        const group = spec.closing
          .slice(index, last + 1)
          .reduce((sum, line) => sum + (line.runs ? 1 : String(line.text ?? "").split(/\r?\n/).length) * height(line.size ?? 14), 0);
        room(Math.max(codeSide, group));
        pdf.addImage("data:image/png;base64," + code.png, "PNG", page.left + measure - codeSide, y, codeSide, codeSide, undefined, "NONE");
        code.end = y + codeSide;
        code.page = pdf.getNumberOfPages();
        extra = [codeImage(code.png, true)];
      }
    }
    paragraph(block, extra);
    if (code?.last === index) {
      if (code.beside && code.page === pdf.getNumberOfPages() && y < code.end) {
        // The lines beside the code are shorter than it: what follows starts below it.
        word.push(new Paragraph({ spacing: { line: twips(code.end - y), lineRule: LineRuleType.EXACT } }));
        y = code.end;
      } else if (!code.beside) {
        room(codeSide);
        pdf.addImage("data:image/png;base64," + code.png, "PNG", page.left, y, codeSide, codeSide, undefined, "NONE");
        y += codeSide;
        word.push(new Paragraph({ children: [codeImage(code.png, false)] }));
      }
      code = null;
    }
  }
  for (const note of spec.after) {
    blank(1);
    paragraph({ text: note, size: 11 });
  }
  // As in the originals, the closing line ends at the foot of the page. When
  // a blank line before it would push it alone onto a new page, it follows
  // the body directly.
  if (spec.purpose) {
    use(11);
    const lines = String(spec.purpose)
      .split(/\r?\n/)
      .flatMap((part) => (part ? pdf.splitTextToSize(part, measure) : [""]));
    if (y + height(14) + lines.length * height(11) <= limit + 0.01)
      blank(Math.max(1, Math.floor((spec.closingEnd - lines.length * height(11) - y) / height(14))));
    paragraph({ text: spec.purpose, size: 11, align: "justify" });
  }
  const pages = pdf.getNumberOfPages();
  if (pages > 1)
    for (let i = 1; i <= pages; i++) {
      pdf.setPage(i);
      use(9);
      pdf.text("Seite " + i + " von " + pages, page.left + measure / 2, page.height - 10, { align: "center" });
    }
  const doc = new Document({
    styles: letterStyles(face, 14),
    sections: [
      {
        properties: { page: letterPaper },
        ...(pages > 1 ? { footers: { default: pageCounts(PageNumber.TOTAL_PAGES) } } : {}),
        children: word,
      },
    ],
  });
  return {
    pdf: pdf.output("blob"),
    docx: await Packer.toBlob(doc),
    geometry: { tableTop, end: y, pages },
  };
}
