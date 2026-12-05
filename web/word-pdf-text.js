import { PDFHexString, PDFName } from "pdf-lib";

// The raster page already paints each glyph. A Type 3 font with empty glyphs
// gives the selection layer exact widths and a standard Unicode mapping,
// independently of the fonts installed in the browser or PDF reader.
function registerTextFont(context, symbols, emptyGlyph) {
  const differences = [1], widths = [], glyphs = { ".notdef": emptyGlyph }, mappings = [];
  for (const [symbol, code] of symbols) {
    const name = "g" + code;
    differences.push(name);
    widths.push(1000);
    glyphs[name] = emptyGlyph;
    // ToUnicode destinations are UTF-16BE without a byte-order mark.
    mappings.push("<" + code.toString(16).padStart(2, "0") + "> <" + PDFHexString.fromText(symbol).asString().slice(4) + ">");
  }
  const cmap = [
    "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /WordText def", "/CMapType 2 def",
    "1 begincodespacerange", "<00> <FF>", "endcodespacerange",
    mappings.length + " beginbfchar", ...mappings, "endbfchar",
    "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
  ].join("\n");
  return context.register(context.obj({
    Type: "Font", Subtype: "Type3", FontBBox: [0, -200, 1000, 800],
    FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: glyphs,
    Encoding: { Type: "Encoding", Differences: differences }, FirstChar: 1,
    LastChar: symbols.size, Widths: widths, Resources: {},
    ToUnicode: context.register(context.flateStream(cmap)),
  }));
}

export function addPageText(sheet, page, bounds) {
  const context = sheet.doc.context;
  const fonts = [], codes = new Map(), commands = ["q", "BT", "3 Tr"];
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const sx = sheet.getWidth() / bounds.width, sy = sheet.getHeight() / bounds.height;
  let activeFont = -1;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (element.closest("style, script") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    for (const { segment, index } of segmenter.segment(node.data)) {
      range.setStart(node, index);
      range.setEnd(node, index + segment.length);
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      let glyph = codes.get(segment);
      if (!glyph) {
        // A CMap bfchar section may contain up to 100 entries.
        if (!fonts.length || fonts.at(-1).size === 100) fonts.push(new Map());
        const font = fonts.at(-1);
        glyph = { font: fonts.length - 1, code: font.size + 1 };
        font.set(segment, glyph.code);
        codes.set(segment, glyph);
      }
      if (activeFont !== glyph.font) {
        activeFont = glyph.font;
        commands.push("/WordText" + activeFont + " 1 Tf");
      }
      const x = (rect.left - bounds.left) * sx;
      const y = (bounds.bottom - rect.bottom + rect.height * 0.2) * sy;
      const matrix = [rect.width * sx, 0, 0, rect.height * sy, x, y].map(n => n.toFixed(4));
      commands.push(matrix.join(" ") + " Tm <" + glyph.code.toString(16).padStart(2, "0") + "> Tj");
    }
  }
  if (!fonts.length) return;
  const emptyGlyph = context.register(context.stream("1000 0 0 -200 1000 800 d1\n"));
  fonts.forEach((font, i) => {
    sheet.node.setFontDictionary(PDFName.of("WordText" + i), registerTextFont(context, font, emptyGlyph));
  });
  commands.push("ET", "Q");
  sheet.node.addContentStream(context.register(context.flateStream(commands.join("\n"))));
}
