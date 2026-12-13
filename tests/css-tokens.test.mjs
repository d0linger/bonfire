// Colours and text sizes come from the tokens in app.css's :root, so dark mode
// has no gaps and the type keeps its steps. A declaration may name a raw
// colour only when it defines a custom property; a text size of 11 to 18
// pixels, in px or rem, takes a --text-* token, also inside a font shorthand.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const sheets = readdirSync("web").filter((name) => name.endsWith(".css"));

// The declarations of a stylesheet: the text before each ";" or "}", without
// the selectors and at-rules before each "{".
function declarations(css) {
  const found = [];
  let text = "";
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (char === "{") text = "";
    else if (char === ";" || char === "}") {
      const at = text.indexOf(":");
      if (at > 0) found.push([text.slice(0, at).trim(), text.slice(at + 1).trim()]);
      text = "";
    } else text += char;
  }
  return found;
}
// A rem size of 11 to 18 pixels at the 16-pixel root size.
const remInRange = (value) => [...value.matchAll(/(?<![\w.])(\d*\.?\d+)rem\b/g)].some(([, n]) => Number(n) * 16 >= 11 && Number(n) * 16 <= 18);
const rawColour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(?:white|black)\b/i;
// Whether a declaration names a raw colour. A font's family name is no
// colour, quoted anywhere or as the font-family itself.
const namesColour = (property, value) =>
  !property.startsWith("--") && !["src", "font-family"].includes(property) && rawColour.test(value.replace(/"[^"]*"|'[^']*'/g, '""'));

test("colours come from custom properties", () => {
  const raw = sheets.flatMap((name) =>
    declarations(readFileSync("web/" + name, "utf8"))
      .filter(([property, value]) => namesColour(property, value))
      .map(([property, value]) => name + ": " + property + ": " + value),
  );
  assert.deepEqual(raw, []);
});

// CSS whitespace: space, tab, line feed, form feed and carriage return.
const cssSpace = /[ \t\n\f\r]/;
// A font shorthand without its line height: the value after the first "/"
// outside parentheses, spaced or not, with a function such as calc() whole.
function withoutLineHeight(value) {
  let depth = 0;
  for (let at = 0; at < value.length; at++) {
    if (value[at] === "(") depth++;
    else if (value[at] === ")") depth--;
    else if (value[at] === "/" && !depth) {
      let end = at + 1;
      while (end < value.length && cssSpace.test(value[end])) end++;
      for (let inner = 0; end < value.length && (inner || !cssSpace.test(value[end])); end++)
        inner += value[end] === "(" ? 1 : value[end] === ")" ? -1 : 0;
      return value.slice(0, at) + " " + value.slice(end);
    }
  }
  return value;
}
// The size a font-size declaration or a font shorthand sets: in the shorthand
// the first length once the line height is set aside.
const sizeOf = (property, value) =>
  property === "font-size"
    ? value
    : property === "font"
      ? (/(?:^|\s)(\d*\.?\d+(?:px|rem))(?=\s|$)/.exec(withoutLineHeight(value))?.[1] ?? "")
      : "";
// A px size of 11 to 18 pixels, both included, or a rem size in that range.
const looseSize = (size) =>
  [...size.matchAll(/(?<![\w.])(\d*\.?\d+)px\b/g)].some(([, n]) => Number(n) >= 11 && Number(n) <= 18) || remInRange(size);

test("text sizes between 11 and 18 pixels are tokens", () => {
  const loose = sheets.flatMap((name) =>
    declarations(readFileSync("web/" + name, "utf8"))
      .filter(([property, value]) => looseSize(sizeOf(property, value)))
      .map(([property, value]) => name + ": " + property + ": " + value),
  );
  assert.deepEqual(loose, []);
});

test("a font shorthand's size is read before its line height", () => {
  assert.equal(sizeOf("font", "500 11.5px/1 var(--font)"), "11.5px");
  assert.equal(sizeOf("font", "italic 600 0.875rem system-ui"), "0.875rem");
  assert.equal(sizeOf("font", "400 var(--text-md)/1.45 var(--font)"), "");
  assert.equal(sizeOf("font", "400 var(--text-md) / 16px var(--font)"), "");
  assert.equal(sizeOf("font", "400 var(--text-md)/16px var(--font)"), "");
  assert.equal(sizeOf("font", "500 11.5px / 1 var(--font)"), "11.5px");
  assert.equal(sizeOf("font", "inherit"), "");
  assert.ok(looseSize(sizeOf("font", "500 11.5px/1 var(--font)")));
  assert.ok(!looseSize(sizeOf("font", "700 24px/1.2 var(--font)")));
  // A line height in a function, spaced, is set aside whole.
  assert.equal(sizeOf("font", "400 var(--text-md) / calc(1em + 14px + 1px) sans-serif"), "");
  assert.equal(sizeOf("font", "500 12px / calc(1em + (2px * 3)) var(--font)"), "12px");
  assert.equal(sizeOf("font", "400 var(--text-md) /\tcalc(1em + 14px + 1px) sans-serif"), "");
  assert.equal(sizeOf("font", "400 var(--text-md)\n/\n16px var(--font)"), "");
  // The range is 11 to 18 pixels, both included.
  assert.deepEqual(["10.5px", "11px", "18px", "18.5px", "111px"].map(looseSize), [false, true, true, false, false]);
  // A rem size is read with or without its leading zero.
  assert.deepEqual([".875rem", "0.875rem", ".5rem", "1.25rem"].map(looseSize), [true, true, false, false]);
  assert.equal(sizeOf("font", "600 .875rem system-ui"), ".875rem");
});

test("a font's family name is no colour", () => {
  assert.equal(namesColour("font-family", '"Black Ops One", sans-serif'), false);
  assert.equal(namesColour("font", '400 1rem "White Rabbit"'), false);
  assert.equal(namesColour("color", "black"), true);
  assert.equal(namesColour("border", "1px solid #000"), true);
  assert.equal(namesColour("--ink", "#000"), false);
});

test("the declaration reader sees through selectors and at-rules", () => {
  assert.deepEqual(declarations("@media (max-width: 600px) { a:hover { color: #fff; --x: 1px } }"), [
    ["color", "#fff"],
    ["--x", "1px"],
  ]);
});
