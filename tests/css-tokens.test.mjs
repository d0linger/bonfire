// Colours come from the tokens in app.css's :root, so dark mode
// has no gaps. A declaration may name a raw colour only when it defines a
// custom property.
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
const rawColour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(?:white|black)\b/i;

test("colours come from custom properties", () => {
  const raw = sheets.flatMap((name) =>
    declarations(readFileSync("web/" + name, "utf8"))
      .filter(([property, value]) => !property.startsWith("--") && property !== "src" && rawColour.test(value))
      .map(([property, value]) => name + ": " + property + ": " + value),
  );
  assert.deepEqual(raw, []);
});

test("the declaration reader sees through selectors and at-rules", () => {
  assert.deepEqual(declarations("@media (max-width: 600px) { a:hover { color: #fff; --x: 1px } }"), [
    ["color", "#fff"],
    ["--x", "1px"],
  ]);
});
