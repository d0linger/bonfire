// @ts-check
// The letter that asks one of last year's sponsors for support again: what they
// gave, what it is for this time, until when to answer, and a slip to tick, cut
// off and send back. The slip takes the lower third of the page, so a stack of
// letters is cut in one go and a slip fits a long envelope. Several letters
// make one PDF and one Word file, each on a page of its own.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
} from "docx";
import { eur, laterDay } from "./domain.js";
import { PT, germanDate, letterDocument, letterPaper, letterStyles, letterhead, measure, page, pageCounts, twips } from "./letter.js";
import { letterErrors } from "./letter-errors.js";

/** @typedef {{text: string, bold?: boolean}} Run a piece of text in one weight */
/** @typedef {{runs: Run[], after?: number, box?: boolean, keep?: boolean}} Line a paragraph, the space below it in mm, whether a
 *   box to tick stands before it, and whether it stays on the page of the next */
/** @typedef {{Label: string, Cents: number, Event: string, Date: string}} Gift what a sponsor paid last year, and for which event */

// "Am 19. und 20. Juni 2027", "Vom 30. April bis 02. Mai 2027".
/** @param {string} from @param {string} to */
export function dayRange(from, to) {
  if (!to || to <= from) return "Am " + germanDate(from);
  const [year, month, day] = from.split("-");
  const first = to.startsWith(year + "-" + month) ? day + "." : to.startsWith(year) ? germanDate(from).slice(0, -5) : germanDate(from);
  return laterDay(from, 1) === to ? "Am " + first + " und " + germanDate(to) : "Vom " + first + " bis " + germanDate(to);
}
const lines = (/** @type {string | undefined} */ text) => String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/**
 * What the letter says. What it states about the sponsor, the event and the day
 * to answer always stands; the wording in between, the heading and the
 * signatures follow the template.
 * @param {{date: string, title: string, note: string, footer: string}} s the letter's day and the template's heading, text and signatures
 * @param {{organization?: Record<string, any>, contact?: Record<string, any>, gifts: Gift[], until?: string,
 *   occasion?: {Name: string, Starts: string, Ends: string} | null}} about occasion: the event support is asked for
 */
export function requestTables(s, { organization, contact, gifts, until, occasion }) {
  const fields = organization?.Fields || {}, name = contact?.Label || "Empfänger offen";
  // A fiscal year can lie in two calendar years, and what was paid in both was in neither alone.
  const years = [...new Set(gifts.map((gift) => gift.Date.slice(0, 4)))].sort(), named = new Intl.ListFormat("de").format(years);
  // Written before the year is over, "last year" would be another one.
  const last = years.length === 1 && Number(s.date.slice(0, 4)) === Number(years[0]) + 1;
  const what = [...new Set(gifts.map((gift) => gift.Label))].join(", "), events = new Set(gifts.map((gift) => gift.Event));
  const sum = eur(gifts.reduce((total, gift) => total + gift.Cents, 0));
  // A salutation of one's own may end with "!", after which a sentence starts.
  const own = String(contact?.Fields?.salutation || "").trim();
  const salutation = !own ? "Sehr geehrte Damen und Herren," : /[,!]$/.test(own) ? own : own + ",";
  const when = last ? "im vergangenen Jahr" : (years.length > 1 ? "in den Jahren " : "im Jahr ") + named;
  const signs = s.footer.split(",").map((role) => role.trim()).filter(Boolean).slice(0, 3);
  const event = events.size === 1 && [...events][0];
  const wording = [
    occasion && occasion.Ends >= s.date ? dayRange(occasion.Starts, occasion.Ends) + " feiern wir wieder." : "Auch diesmal bitten wir Sie um Ihre Unterstützung.",
    s.note.trim() || fields.purpose?.trim() || "Ihr Beitrag hilft uns, Ausrüstung für unsere Einsätze anzuschaffen.",
    "Bitte geben Sie uns " + (until ? "bis " + germanDate(until) + " " : "") + "Bescheid.",
  ].join(" ");
  return {
    request: true,
    logo: organization?.File || "",
    sender: organization?.File ? [] : [organization?.Label || "", ...lines(organization?.Address)].filter(Boolean),
    address: [name, ...lines(contact?.Address)],
    placeDate: [fields.place, germanDate(s.date)].filter(Boolean).join(", "),
    heading: (occasion ? occasion.Name + ": " : "") + s.title,
    salutation,
    thanks: [
      { text: (salutation.endsWith("!") ? "I" + when.slice(1) : when) + " haben Sie " + (event ? "unsere Veranstaltung „" + event + "“" : "uns") + " mit " },
      { text: sum, bold: true },
      { text: " unterstützt (" + what + "). Dafür danken wir Ihnen herzlich." },
    ],
    wording: lines(wording),
    signatures: signs.length ? signs : ["Kommandant", "Kassier"],
    slip: {
      to: [organization?.Label, ...lines(organization?.Address)].filter(Boolean).join(", "),
      from: name,
      again: (last ? "Wie im Vorjahr: " : "Wie " + named + ": ") + what + ", " + sum,
    },
  };
}

const size = 11, indent = 6.5;
// Two thirds down the page the slip begins; a longer text may push it down.
const third = (page.height * 2) / 3;
const limit = page.height - page.bottom;

/** Sets a letter in the PDF and in Word alike: the same lines at the same height. */
class Sheet {
  /** @param {any} pdf @param {any} face */
  constructor(pdf, face) {
    this.pdf = pdf;
    this.face = face;
    this.tall = size * face.line * PT;
    this.base = size * face.ascent * PT;
    /** @type {(Paragraph | Table)[]} */
    this.word = [];
    this.y = page.top;
  }
  type(bold = false) {
    this.pdf.setFont(this.face.pdf, bold ? "bold" : "normal");
    this.pdf.setFontSize(size);
  }
  /** @param {Run} run @returns {number} */
  wide({ text, bold }) {
    this.type(bold);
    return this.pdf.getTextWidth(text);
  }
  turn() {
    this.pdf.addPage();
    this.y = page.top;
  }
  /** The lines of a text: broken after a space, or within a word wider than the line. @param {Run[]} runs @param {number} room */
  broken(runs, room) {
    /** @type {Run[][]} */
    const parts = [[]];
    for (const { text, bold } of runs)
      for (const piece of text.split(/(?<= )/)) {
        const chunks = this.wide({ text: piece.trimEnd(), bold }) > room ? this.pdf.splitTextToSize(piece, room) : [piece];
        chunks.forEach((/** @type {string} */ chunk, /** @type {number} */ i) => {
          parts[parts.length - 1].push({ text: chunk, bold });
          if (chunk.endsWith(" ") || i < chunks.length - 1) parts.push([]);
        });
      }
    /** @type {Run[][]} */
    const lines = [[]];
    let used = 0;
    for (const part of parts) {
      const all = part.reduce((n, run) => n + this.wide(run), 0), last = part[part.length - 1];
      // The space a line ends with does not count.
      const seen = last ? all - this.wide(last) + this.wide({ ...last, text: last.text.trimEnd() }) : 0;
      if (used && used + seen > room + 0.01) {
        lines.push([]);
        used = 0;
      }
      lines[lines.length - 1].push(...part);
      used += all;
    }
    return lines;
  }
  /** @param {Line} line */
  put({ runs, after = 0, box = false, keep = false }) {
    const { pdf, tall, base } = this, from = page.left + (box ? indent : 0);
    for (const [i, line] of this.broken(runs, measure - (box ? indent : 0)).entries()) {
      if (this.y + tall > limit + 0.01) this.turn();
      if (box && !i) {
        pdf.setLineWidth(0.25);
        pdf.rect(page.left, this.y + base - 2.9, 3.1, 3.1);
      }
      let x = from;
      for (const run of line) {
        const width = this.wide(run);
        pdf.text(run.text, x, this.y + base);
        x += width;
      }
      this.y += tall;
    }
    this.y += after;
    this.word.push(
      new Paragraph({
        keepNext: keep,
        spacing: { after: twips(after) },
        ...(box ? { indent: { left: twips(indent), hanging: twips(indent) }, tabStops: [{ type: TabStopType.LEFT, position: twips(indent) }] } : {}),
        children: [
          ...(box ? [new TextRun({ text: "☐", font: "MS Gothic" }), new TextRun({ children: [new Tab()] })] : []),
          ...runs.map(({ text, bold }) => new TextRun({ text, bold })),
        ],
      }),
    );
  }
  /** One line at the right margin. @param {string} text */
  right(text) {
    this.type();
    this.pdf.text(text, page.left + measure, this.y + this.base, { align: "right" });
    this.y += this.tall;
    this.word.push(new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun(text)] }));
  }
  /** An empty stretch, in Word a line of just that height. @param {number} height @param {object} [more] */
  space(height, more = {}) {
    this.y += height;
    this.word.push(new Paragraph({ spacing: { line: twips(height), lineRule: LineRuleType.EXACT }, ...more }));
  }
  /** Lines to sign on, side by side, each with who signs below it. @param {string[]} names */
  signatures(names) {
    const { pdf, tall, base, y } = this, width = Math.min(60, (measure - 10 * (names.length - 1)) / names.length);
    const gap = names.length > 1 ? (measure - width * names.length) / (names.length - 1) : 0;
    this.type();
    const texts = names.map((name) => pdf.splitTextToSize(name, width));
    pdf.setLineWidth(0.25);
    texts.forEach((text, i) => {
      const x = page.left + i * (width + gap);
      pdf.line(x, y, x + width, y);
      text.forEach((/** @type {string} */ line, /** @type {number} */ n) => pdf.text(line, x, y + 0.6 + n * tall + base));
    });
    this.y += 0.6 + Math.max(...texts.map((text) => text.length)) * tall;
    const none = { style: BorderStyle.NONE, size: 0, color: "auto" }, bare = { top: none, bottom: none, left: none, right: none };
    const cell = (/** @type {number} */ of, /** @type {string} */ text = "", signed = false) =>
      new TableCell({
        width: { size: twips(of), type: WidthType.DXA },
        borders: signed ? { ...bare, top: { style: BorderStyle.SINGLE, size: 6, color: "000000" } } : bare,
        margins: { top: twips(0.6), bottom: 0, left: 0, right: 0 },
        children: [new Paragraph({ children: [new TextRun(text)] })],
      });
    const columns = names.flatMap((_, i) => (i ? [gap, width] : [width])).map(twips);
    this.word.push(
      new Table({
        layout: TableLayoutType.FIXED,
        width: { size: columns.reduce((a, b) => a + b, 0), type: WidthType.DXA },
        columnWidths: columns,
        indent: { size: 0, type: WidthType.DXA },
        borders: { ...bare, insideHorizontal: none, insideVertical: none },
        rows: [new TableRow({ children: names.flatMap((name, i) => [...(i ? [cell(gap)] : []), cell(width, name, true)]) })],
      }),
    );
  }
}

/**
 * The slip to cut off, on the lower third of the page or, below a longer text,
 * as far down as it fits. It keeps together, on a page of its own if need be.
 * @param {Sheet} sheet @param {ReturnType<typeof requestTables>["slip"]} slip
 */
function drawSlip(sheet, slip) {
  const { pdf, tall, word } = sheet, above = 6, sign = 13, beside = 17;
  /** @type {Line[]} */
  const said = [
    { runs: [{ text: "Antwort", bold: true }, { text: " an " + slip.to }], after: 3 },
    { runs: [{ text: slip.from }], after: 3.5 },
    { runs: [{ text: slip.again }], after: 2.5, box: true },
    { runs: [{ text: "Anders: " + "_".repeat(48) + " € " + "_".repeat(14) }], after: 2.5, box: true },
    { runs: [{ text: "Diesmal leider nicht" }], box: true },
  ];
  // With the room to sign it and the line Word ends a letter with.
  const needed = said.reduce((n, { runs, after = 0, box }) => n + sheet.broken(runs, measure - (box ? indent : 0)).length * tall + after, above + sign + 0.6 + 2 * tall);
  const start = Math.min(third, limit - needed);
  if (Math.max(start, sheet.y + 4) + needed > limit + 0.01) {
    sheet.turn();
    word.push(new Paragraph({ pageBreakBefore: true, spacing: { line: 20, lineRule: LineRuleType.EXACT } }));
  }
  const cut = Math.max(start, sheet.y + 4);
  // Dashed across the page, a little short of its edges.
  sheet.space(cut - sheet.y, {
    indent: { left: -twips(beside), right: -twips(beside) },
    border: { bottom: { style: BorderStyle.DASHED, size: 6, color: "808080", space: 0 } },
  });
  pdf.setLineWidth(0.25);
  pdf.setDrawColor(128);
  pdf.setLineDashPattern([1.4, 1.1], 0);
  pdf.line(page.left - beside, cut, page.width - page.left + beside, cut);
  pdf.setLineDashPattern([], 0);
  pdf.setDrawColor(0);
  sheet.space(above);
  for (const line of said) sheet.put(line);
  sheet.space(sign);
  sheet.signatures(["Datum, Unterschrift"]);
  return cut;
}

/**
 * Draws one letter on the pages from the current one on.
 * @param {any} pdf @param {any} face @param {ReturnType<typeof requestTables>} spec
 */
function drawRequest(pdf, face, spec) {
  const first = pdf.getNumberOfPages(), sheet = new Sheet(pdf, face), head = letterhead(pdf, face, spec), gap = sheet.tall * 0.6;
  sheet.word.push(...head.word);
  sheet.y = head.y;
  // The recipient stands where the invoice letter has it.
  sheet.space(2 * 14 * face.line * PT);
  if (spec.address.flatMap((text) => sheet.broken([{ text }], measure)).length > 7) throw letterErrors.address();
  for (const text of spec.address) sheet.put({ runs: [{ text }] });
  sheet.right(spec.placeDate);
  sheet.space(sheet.tall);
  sheet.put({ runs: [{ text: spec.heading, bold: true }], after: sheet.tall });
  sheet.put({ runs: [{ text: spec.salutation }], after: gap });
  sheet.put({ runs: spec.thanks, after: gap });
  for (const text of spec.wording) sheet.put({ runs: [{ text }], after: gap });
  // The greeting stays with the lines signed below it.
  if (sheet.y + 2 * sheet.tall + 16 > limit) sheet.turn();
  sheet.put({ runs: [{ text: "Mit freundlichen Grüßen" }], keep: true });
  sheet.space(13, { keepNext: true });
  sheet.signatures(spec.signatures);
  const cut = drawSlip(sheet, spec.slip), pages = pdf.getNumberOfPages() - first + 1;
  if (pages > 1)
    for (let i = 1; i <= pages; i++) {
      pdf.setPage(first + i - 1);
      pdf.setFont(face.pdf, "normal");
      pdf.setFontSize(9);
      pdf.text("Seite " + i + " von " + pages, page.width / 2, page.height - 10, { align: "center" });
    }
  return { word: sheet.word, pages, cut, end: sheet.y };
}

/**
 * The letters as one PDF and one Word file. fonts: as for the other letters.
 * @param {{title: string, font: string, tables: ReturnType<typeof requestTables>}[]} letters
 * @param {{regular: string, bold: string} | null} fonts
 */
export async function renderRequests(letters, fonts) {
  const { pdf, face } = letterDocument(letters[0].font, fonts);
  pdf.setProperties({ title: letters[0].title });
  // Each is for somebody else, so two never share a sheet, and the slip is a
  // third of the page only at its full size.
  pdf.viewerPreferences({ Duplex: "Simplex", PrintScaling: "None" });
  const drawn = letters.map(({ tables }, i) => {
    if (i) pdf.addPage();
    return drawRequest(pdf, face, tables);
  });
  const counted = drawn.some(({ pages }) => pages > 1);
  const word = new Document({
    styles: letterStyles(face, size),
    sections: drawn.map(({ word: children, pages }) => ({
      properties: { page: { ...letterPaper, pageNumbers: { start: 1 } } },
      // A section without a footer takes over the one before it.
      ...(counted ? { footers: { default: pages > 1 ? pageCounts(PageNumber.TOTAL_PAGES_IN_SECTION) : new Footer({ children: [new Paragraph({})] }) } } : {}),
      children,
    })),
  });
  return { pdf: pdf.output("blob"), docx: await Packer.toBlob(word), geometry: drawn.map(({ pages, cut, end }) => ({ pages, cut, end })) };
}
