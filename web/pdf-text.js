// The built-in PDF fonts (Helvetica, Times, Courier) only know the
// Windows-1252 characters. jsPDF writes a string with any other character as
// two-byte text, which those fonts print as a quotation mark followed by
// spaced-out letters: the minus sign of an expense turned "−€ 12,00" into
// garbage. Text drawn in a built-in font therefore gets its few typographic
// characters replaced by their Windows-1252 neighbours first.
const decoder = new TextDecoder("windows-1252");
const winAnsi = new Set(
  decoder.decode(Uint8Array.from({ length: 224 }, (_, i) => i + 32)),
);
const replacements = new Map([
  ["−", "-"], // minus sign
  ["‐", "-"], // hyphen
  ["‑", "-"], // non-breaking hyphen
  ["‒", "–"], // figure dash
  [" ", " "], // figure space
  [" ", " "], // thin space
  [" ", " "], // hair space
  [" ", " "], // narrow no-break space
  ["→", "->"],
  ["←", "<-"],
  ["≤", "<="],
  ["≥", ">="],
  ["≈", "~"],
  ["✓", "x"],
  ["✕", "x"],
]);

export function winAnsiText(text) {
  let out = "";
  for (const c of String(text)) {
    if (c === "\n" || c === "\r" || c === "\t" || winAnsi.has(c)) out += c;
    else if (replacements.has(c)) out += replacements.get(c);
    else if (/\p{M}/u.test(c)) continue;
    else {
      const plain = c.normalize("NFKD").replace(/\p{M}/gu, "");
      out += [...plain].every((p) => winAnsi.has(p)) && plain ? plain : "?";
    }
  }
  return out;
}

const plain = (value) =>
  Array.isArray(value) ? value.map(plain) : typeof value === "string" ? winAnsiText(value) : value;

// standardFontText makes one jsPDF document clean the text it draws or
// measures while a built-in font is selected. An embedded font such as
// Carlito keeps every character it has a glyph for.
export function standardFontText(pdf) {
  const builtIn = () => pdf.getFont().encoding === "WinAnsiEncoding";
  // Wrapped lines keep their characters, as the Word copy reuses them; they
  // are cleaned where they are drawn.
  for (const name of ["text", "getTextWidth", "getStringUnitWidth"]) {
    const original = pdf[name].bind(pdf);
    pdf[name] = (value, ...rest) => original(builtIn() ? plain(value) : value, ...rest);
  }
  return pdf;
}
