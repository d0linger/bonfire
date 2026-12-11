import { jsPDF } from "jspdf";
import { standardFontText } from "./pdf-text.js";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableCell,
  TableRow,
  WidthType,
  HeightRule,
  BorderStyle,
  AlignmentType,
  TableLayoutType,
  ImageRun,
} from "docx";
import { addCarlito, pngSize } from "./letter.js";

// The two copies use the same wrapped lines and the same physical line height.
export async function guestSheets(s, fonts = null) {
  const pdf = standardFontText(new jsPDF({ unit: "mm", format: [s.width, s.height] }));
  pdf.setProperties({ title: s.title || "" });
  if (fonts) addCarlito(pdf, fonts);
  const face = fonts ? "Carlito" : s.font === "carlito" ? "helvetica" : s.font;
  const left = 15,
    top = 12,
    lineHeight = 6,
    half = s.height / 2;
  const groups = [[]],
    width = s.width - 2 * left;
  pdf.setFont(face, "normal");
  pdf.setFontSize(10);
  const notes = (s.tables.after || []).filter(Boolean).flatMap((t) => pdf.splitTextToSize(t, width * 0.97));
  const cap = Math.floor((half - 2 * top) / lineHeight) - 2 - notes.length;
  if (cap < 2) throw Error("The price-list note exceeds the space on the half-page layout.");
  for (const block of s.tables.blocks) {
    pdf.setFont(face, "bold");
    if (pdf.getTextWidth(block.headers[0]) > width * 0.61)
      throw Error("The category heading exceeds the name column: " + block.headers[0]);
    pdf.setFont(face, "normal");
    let heading = true;
    for (const [item, unit, price] of block.rows) {
      const names = pdf.splitTextToSize(item, width * 0.61),
        units = pdf.splitTextToSize(unit || "", width * 0.18);
      const count = Math.max(names.length, units.length, 1);
      if (count + 1 > cap)
        throw Error("A price list entry exceeds half a page.");
      if (groups.at(-1).length + count + Number(heading) > cap) {
        groups.push([]);
        heading = true;
      }
      if (heading)
        groups
          .at(-1)
          .push({
            name: block.headers[0],
            unit: block.headers[1],
            price: block.headers[2],
            bold: true,
          });
      heading = false;
      for (let i = 0; i < count; i++)
        groups
          .at(-1)
          .push({
            name: names[i] || "",
            unit: units[i] || "",
            price: i === 0 ? price : "",
          });
    }
  }
  const mm = (n) => Math.round((n * 1440) / 25.4),
    children = [];
  for (const [page, group] of groups.entries()) {
    if (page) pdf.addPage();
    pdf.setDrawColor(190);
    pdf.setLineDashPattern([2, 2]);
    pdf.line(left, half, s.width - left, half);
    for (let copy = 0; copy < 2; copy++) {
      const lines = [
        { name: s.title, bold: true },
        { name: s.event + " · " + (page + 1) + " / " + groups.length },
        ...group,
        ...notes.map((name) => ({ name, full: true })),
      ];
      const wordRows = [],
        columns = [0.65, 0.19, 0.16].map((n) => mm(width * n));
      if (page > 0 && copy === 0)
        children.push(
          new Paragraph({
            pageBreakBefore: true,
            spacing: { line: 1, lineRule: "exact", after: 0 },
          }),
        );
      lines.forEach((line, i) => {
        pdf.setFont(face, line.bold ? "bold" : "normal");
        pdf.setFontSize(i === 0 ? 14 : 10);
        const y = top + copy * half + i * lineHeight;
        pdf.text(line.name, left, y);
        if (line.unit) pdf.text(line.unit, left + width * 0.65, y);
        if (line.price)
          pdf.text(line.price, left + width, y, { align: "right" });
        const full = i < 2 || line.full;
        const cells = full ? [line.name] : [line.name, line.unit, line.price];
        wordRows.push(
          new TableRow({
            height: { value: mm(lineHeight), rule: HeightRule.EXACT },
            children: cells.map(
              (text, j) =>
                new TableCell({
                  width: {
                    size: full ? mm(width) : columns[j],
                    type: WidthType.DXA,
                  },
                  columnSpan: full ? 3 : 1,
                  children: [
                    new Paragraph({
                      alignment:
                        j === 2 ? AlignmentType.RIGHT : AlignmentType.LEFT,
                      spacing: { before: 0, after: 0 },
                      children: [
                        new TextRun({
                          text: text || "",
                          bold: line.bold,
                          size: i === 0 ? 28 : 20,
                          font:
                            {
                              carlito: "Calibri",
                              times: "Times New Roman",
                              courier: "Courier New",
                            }[s.font] || "Arial",
                        }),
                      ],
                    }),
                  ],
                }),
            ),
          }),
        );
      });
      const borders = Object.fromEntries(
        [
          "top",
          "bottom",
          "left",
          "right",
          "insideHorizontal",
          "insideVertical",
        ].map((edge) => [edge, { style: BorderStyle.NONE, size: 0 }]),
      );
      children.push(
        new Table({
          layout: TableLayoutType.FIXED,
          width: { size: mm(width), type: WidthType.DXA },
          columnWidths: columns,
          borders,
          rows: wordRows,
        }),
      );
      if (copy === 0)
        children.push(
          new Paragraph({
            spacing: {
              line: mm(half - lines.length * lineHeight),
              lineRule: "exact",
              before: 0,
              after: 0,
            },
          }),
        );
    }
  }
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: mm(s.width), height: mm(s.height) },
            margin: {
              left: mm(left),
              right: mm(left),
              top: mm(top - 3),
              bottom: mm(6),
            },
          },
        },
        children,
      },
    ],
  });
  return { pdf: pdf.output("blob"), docx: await Packer.toBlob(doc) };
}

// The guest price list to put up, set as the brigade's poster (profile
// guest_poster_letter_or_a4): the event as the title, each category between
// dashed rules, an item's name in bold with its note and allergen letters
// smaller, up to two sizes with their prices side by side, then the allergen
// footnote, the closing line and the logo at the foot. Nothing is shrunk to
// fit: a longer list continues on another sheet.
export async function guestPoster(s, fonts = null) {
  const spec = s.tables;
  const letter = Math.abs(s.width - 215.9) < 1;
  const margin = letter
    ? { left: 25, right: 25, top: 25, bottom: 7.5 }
    : { left: 18, right: 18, top: 18, bottom: 15 };
  const width = s.width - margin.left - margin.right;
  // Article, then twice a size and its price; measured on A4, in proportion on Letter.
  const columns = [82, 24, 22, 24, 22].map((c) => (c * width) / 174);
  const starts = columns.map((_, i) => margin.left + columns.slice(0, i).reduce((a, b) => a + b, 0));
  const pdf = standardFontText(new jsPDF({ unit: "mm", format: [s.width, s.height], compress: true }));
  pdf.setProperties({ title: s.title || "" });
  const carlito = s.font === "carlito" && !!fonts;
  if (carlito) addCarlito(pdf, fonts);
  const family = carlito ? "Carlito" : s.font === "carlito" ? "helvetica" : s.font;
  const wordFont = { carlito: "Calibri", times: "Times New Roman", courier: "Courier New" }[s.font] || "Arial";
  const lead = (size) => size * 0.3528 * 1.367;
  const set = (size, bold) => {
    pdf.setFont(family, bold ? "bold" : "normal");
    pdf.setFontSize(size);
  };
  const wrap = (text, size, bold, span) => {
    set(size, bold);
    return pdf.splitTextToSize(String(text), span);
  };
  const textWidth = (text, size, bold) => {
    set(size, bold);
    return pdf.getTextWidth(text);
  };
  const [logoWidth, logoHeight] = s.logo ? pngSize(s.logo) : [0, 0];
  const logo = logoWidth && logoHeight
    ? (() => {
        const scale = Math.min(85.75 / logoWidth, 27 / logoHeight);
        const w = logoWidth * scale,
          h = logoHeight * scale;
        return { x: (s.width - w) / 2, y: s.height - margin.bottom - 28 + (27 - h), w, h };
      })()
    : null;
  const floor = logo ? s.height - margin.bottom - 32 : s.height - margin.bottom;
  const title = spec.intro || s.event;
  const pages = [[]];
  let y = margin.top;
  const ensure = (height) => {
    if (y + height <= floor || !pages.at(-1).length) return;
    pages.push([]);
    y = margin.top;
    for (const line of wrap(title, 16, true, width)) {
      pages.at(-1).push({ text: line, size: 16, bold: true, y: y + lead(16) * 0.78, align: "center" });
      y += lead(16);
    }
    y += 4;
  };
  for (const line of wrap(title, 26, true, width)) {
    pages[0].push({ text: line, size: 26, bold: true, y: y + lead(26) * 0.78, align: "center", title: true });
    y += lead(26);
  }
  y += 6;
  // An item's lines: the name in 13 pt bold, its note and allergen letters in
  // 10 pt behind it or below it; its sizes in pairs of two, a single size in
  // the second pair as on the original poster.
  const layout = (item) => {
    const names = wrap(item.name, 13, true, columns[0] - 2);
    const tail = [item.note && "(" + item.note + ")", item.allergens && "(*" + item.allergens + ")"].filter(Boolean).join(" ");
    const text = names.map((line) => [{ text: line, size: 13, bold: true, dx: 0 }]);
    if (tail) {
      const after = textWidth(names.at(-1), 13, true) + 1.5;
      if (after + textWidth(tail, 10, false) <= columns[0] - 2) text.at(-1).push({ text: tail, size: 10, dx: after });
      else for (const line of wrap(tail, 10, false, columns[0] - 2)) text.push([{ text: line, size: 10, dx: 0 }]);
    }
    const pairs = [];
    if (item.sizes.length === 1) pairs.push([null, item.sizes[0]]);
    else for (let i = 0; i < item.sizes.length; i += 2) pairs.push(item.sizes.slice(i, i + 2));
    // A size wider than its column wraps within it, never over a price.
    const rows = pairs.flatMap((pair) => {
      const units = pair.map((size, j) => (size ? wrap(size[0], 10, false, columns[1 + 2 * j] - 3.5) : []));
      return Array.from({ length: Math.max(1, ...units.map((u) => u.length)) }, (_, line) =>
        pair.map((size, j) => (size ? { unit: units[j][line] || "", price: line ? "" : size[1] } : null)),
      );
    });
    return { text, rows, count: Math.max(text.length, rows.length) };
  };
  for (const block of spec.blocks) {
    const heading = wrap(block.headers[0].toLocaleUpperCase("de"), 16, true, width);
    const head = 2 + heading.length * lead(16) + 2 + 3;
    const first = block.items[0] ? layout(block.items[0]).count * lead(13) : 0;
    ensure(head + first);
    pages.at(-1).push(
      { rule: true, y },
      ...heading.map((line, i) => ({ text: line, size: 16, bold: true, y: y + 2 + lead(16) * (i + 0.78), align: "center", section: true })),
      { rule: true, y: y + 2 + heading.length * lead(16) + 1 },
    );
    y += head;
    for (const item of block.items) {
      const { text, rows, count } = layout(item);
      // An item stays together on one page; one taller than a page goes on line by line.
      ensure(count * lead(13));
      for (let i = 0; i < count; i++) {
        ensure(lead(13));
        const base = y + lead(13) * 0.78;
        for (const part of text[i] || [])
          pages.at(-1).push({ ...part, y: base, x: margin.left + part.dx });
        (rows[i] || []).forEach((cell, j) => {
          if (!cell) return;
          // The size keeps a gap to the price before it.
          if (cell.unit) pages.at(-1).push({ text: cell.unit, size: 10, y: base, x: starts[1 + 2 * j] + 3 });
          if (cell.price)
            pages.at(-1).push({ text: cell.price, size: 13, bold: true, y: base, x: starts[2 + 2 * j] + columns[2 + 2 * j], align: "right" });
        });
        y += lead(13);
      }
    }
    y += 6;
  }
  if (spec.footnote) {
    const lines = wrap(spec.footnote, 10, false, width);
    ensure(lines.length * lead(10) + 3);
    for (const line of lines) {
      ensure(lead(10));
      pages.at(-1).push({ text: line, size: 10, y: y + lead(10) * 0.78, x: margin.left });
      y += lead(10);
    }
    y += 4;
  }
  if (spec.closing) {
    const lines = wrap(spec.closing, 11, true, width);
    ensure(lines.length * lead(11));
    for (const line of lines) {
      ensure(lead(11));
      pages.at(-1).push({ text: line, size: 11, bold: true, y: y + lead(11) * 0.78, align: "center" });
      y += lead(11);
    }
  }
  // The template's own footer, if it has one, closes the list.
  if (s.footer) {
    const lines = wrap(s.footer, 9, false, width);
    y += 3;
    ensure(lines.length * lead(9));
    for (const line of lines) {
      ensure(lead(9));
      pages.at(-1).push({ text: line, size: 9, y: y + lead(9) * 0.78, align: "center" });
      y += lead(9);
    }
  }
  for (const [index, ops] of pages.entries()) {
    if (index) pdf.addPage();
    for (const op of ops) {
      if (op.rule) {
        pdf.setDrawColor(0);
        pdf.setLineWidth(0.2);
        pdf.setLineDashPattern([0.8, 0.8], 0);
        pdf.line(margin.left, op.y, s.width - margin.right, op.y);
        pdf.setLineDashPattern([], 0);
        continue;
      }
      set(op.size, op.bold);
      const x = op.align === "center" ? s.width / 2 : op.x;
      pdf.text(op.text, x, op.y, op.align ? { align: op.align } : undefined);
    }
    if (logo) pdf.addImage("data:image/png;base64," + s.logo, "PNG", logo.x, logo.y, logo.w, logo.h, undefined, "FAST");
  }
  // The Word file holds the same poster for editing: paragraphs for the
  // title, headings and notes, a borderless table for each category's items.
  const mm = (n) => Math.round((n * 1440) / 25.4);
  const run = (text, size, bold = false) => new TextRun({ text, size: Math.round(size * 2), bold, font: wordFont });
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const dashed = { style: BorderStyle.DASHED, size: 4, color: "000000", space: 3 };
  const children = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 240 }, children: [run(title, 26, true)] }),
  ];
  for (const block of spec.blocks) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: { top: dashed, bottom: dashed },
        spacing: { before: 120, after: 120 },
        children: [run(block.headers[0].toLocaleUpperCase("de"), 16, true)],
      }),
    );
    const widths = columns.map(mm);
    children.push(
      new Table({
        layout: TableLayoutType.FIXED,
        width: { size: mm(width), type: WidthType.DXA },
        columnWidths: widths,
        borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
        rows: block.items.map((item) => {
          const { text, rows } = layout(item);
          const cell = (j, paragraphs) =>
            new TableCell({ width: { size: widths[j], type: WidthType.DXA }, children: paragraphs });
          const plain = (runs, align = AlignmentType.LEFT) => new Paragraph({ alignment: align, spacing: { before: 0, after: 0 }, children: runs });
          return new TableRow({
            children: [
              cell(0, text.map((line) => plain(line.flatMap((part, k) => [k ? run(" ", 10) : null, run(part.text, part.size, part.bold)].filter(Boolean))))),
              ...[0, 1].flatMap((j) => [
                cell(1 + 2 * j, rows.map((row) => plain([run(row[j]?.unit || "", 10)]))),
                cell(2 + 2 * j, rows.map((row) => plain([run(row[j]?.price || "", 13, true)], AlignmentType.RIGHT))),
              ]),
            ],
          });
        }),
      }),
    );
  }
  if (spec.footnote) children.push(new Paragraph({ spacing: { before: 240, after: 120 }, children: [run(spec.footnote, 10)] }));
  if (spec.closing)
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 240 }, children: [run(spec.closing, 11, true)] }));
  if (s.footer) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [run(s.footer, 9)] }));
  if (logo)
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new ImageRun({
            type: "png",
            data: Uint8Array.from(atob(s.logo), (c) => c.charCodeAt(0)),
            transformation: { width: Math.round((logo.w / 25.4) * 96), height: Math.round((logo.h / 25.4) * 96) },
          }),
        ],
      }),
    );
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: { width: mm(s.width), height: mm(s.height) },
            margin: { left: mm(margin.left), right: mm(margin.right), top: mm(margin.top), bottom: mm(margin.bottom) },
          },
        },
        children,
      },
    ],
  });
  return { pdf: pdf.output("blob"), docx: await Packer.toBlob(doc) };
}
