// Colours and text sizes come from the tokens in app.css's :root, so dark mode
// has no gaps and the type keeps its steps. A declaration may name a raw
// colour only when it defines a custom property; a text size of 11 to 18
// pixels, in px or rem, takes a --text-* token.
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
const remInRange = (value) => [...value.matchAll(/\b(\d*\.?\d+)rem\b/g)].some(([, n]) => Number(n) * 16 >= 11 && Number(n) * 16 <= 18);
const rawColour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(?:white|black)\b/i;

test("colours come from custom properties", () => {
  const raw = sheets.flatMap((name) =>
    declarations(readFileSync("web/" + name, "utf8"))
      .filter(([property, value]) => !property.startsWith("--") && property !== "src" && rawColour.test(value))
      .map(([property, value]) => name + ": " + property + ": " + value),
  );
  assert.deepEqual(raw, []);
});

test("text sizes between 11 and 18 pixels are tokens", () => {
  const loose = sheets.flatMap((name) =>
    declarations(readFileSync("web/" + name, "utf8"))
      .filter(([property, value]) => property === "font-size" && (/\b1[1-8](?:\.\d+)?px\b/.test(value) || remInRange(value)))
      .map(([, value]) => name + ": font-size: " + value),
  );
  assert.deepEqual(loose, []);
});

test("the declaration reader sees through selectors and at-rules", () => {
  assert.deepEqual(declarations("@media (max-width: 600px) { a:hover { color: #fff; --x: 1px } }"), [
    ["color", "#fff"],
    ["--x", "1px"],
  ]);
});
