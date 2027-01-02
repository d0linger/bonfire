// Reads the cells of an Excel file BONFIRE saved, for the tests.
import { strFromU8, unzipSync } from "fflate";

// A sheet's cells as { v, f }, by their place; the first one's unless another is named.
export function sheetOf(bytes, sheet = 1) {
  const parts = unzipSync(new Uint8Array(bytes)), part = (name) => strFromU8(parts[name]);
  const plain = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]);
  const shared = [...part("xl/sharedStrings.xml").matchAll(/<si><t>(.*?)<\/t><\/si>/gs)].map(([, s]) => plain(s));
  const cells = new Map();
  for (const [, at, kind, body] of part("xl/worksheets/sheet" + sheet + ".xml").matchAll(/<c r="([A-Z]\d+)" s="\d+"(?: t="(\w+)")?>(.*?)<\/c>/gs)) {
    const f = /<f>(.*?)<\/f>/s.exec(body)?.[1], v = /<v>(.*?)<\/v>/s.exec(body)?.[1];
    cells.set(at, { v: kind === "s" ? shared[v] : kind === "str" ? plain(v) : Number(v), f: f && plain(f) });
  }
  const find = (text) => [...cells].find(([, c]) => c.v === text)?.[0], right = (text) => cells.get("F" + find(text)?.slice(1));
  // One row's values, an empty cell as "".
  const row = (n) => ["A", "B", "C", "D", "E", "F"].map((letter) => cells.get(letter + n)?.v ?? "");
  return { parts, part, cells, find, right, row };
}
