// A receipt's photo like a scan: the paper's corners are found where it shows,
// and nowhere else; what lies within them stands straight and evenly lit.
// Every picture is drawn here, point by point.
import test from "node:test";
import assert from "node:assert/strict";
import { paperIn } from "../web/paper-edges.js";
import { evened, sizeWithin, straightened } from "../web/receipt-scan.js";

// How a flat sheet lies before the camera: across, down and start as three numbers each, the third for how far away.
const place = (corners) => {
  const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = corners;
  // A point p of the sheet, from 0 to 1 each way, seen as p1/p3 and p2/p3; solved for the four corners by Cramer's rule.
  const e = bx - cx, f = dx - cx, g = ax - bx + cx - dx, h = by - cy, i = dy - cy, j = ay - by + cy - dy, all = e * i - f * h;
  const u = (g * i - f * j) / all, v = (e * j - g * h) / all;
  return [[bx - ax + u * bx, dx - ax + v * dx, ax], [by - ay + u * by, dy - ay + v * dy, ay], [u, v, 1]];
};
// The other way round: where on the sheet a point of the picture lies.
const onSheet = (corners) => {
  const [[a, b, c], [d, e, f], [g, h, i]] = place(corners);
  return (x, y) => {
    const u = (e * i - f * h) * x + (c * h - b * i) * y + b * f - c * e, v = (f * g - d * i) * x + (a * i - c * g) * y + c * d - a * f, w = (d * h - e * g) * x + (b * g - a * h) * y + a * e - b * d;
    return [u / w, v / w];
  };
};
// Always the same grain, neither too even nor too wild.
const grain = (x, y) => (((x * 7919 + y * 104729) ^ (x * y * 31)) >>> 3) % 17;
const planks = (x, y) => 78 + 14 * Math.sin(y / 5 + Math.sin(x / 40)) - (y % 60 < 2 ? 35 : 0);
const cloth = (x, y) => 60 + ((x + y) % 4) * 4;
// Lines of print, grey from this far, with prices to their right, and a square code below: how much of the paper's light is left there.
const print = (u, v) => (v > 0.08 && v < 0.6 && v * 25 % 1 > 0.6 && ((u > 0.1 && u < 0.5 + 0.2 * Math.sin(v * 90)) || (u > 0.75 && u < 0.9)) ? 0.66
  : v > 0.66 && v < 0.9 && u > 0.25 && u < 0.75 && (Math.floor(u * 40) * 7 + Math.floor(v * 60) * 13) % 5 < 2 ? 0.27 : 1);

const brown = [1, 0.8, 0.62], white = [1, 0.98, 0.94];
/** corners in points; paper: how light it is; hollow: only a line along its edge is there; curl: how far its sides bend; light: how much of its light each point has */
function photo({ width = 240, height = 320, corners = null, paper = 225, hollow = false, curl = 0, table = planks, colour = brown, light = () => 1 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4), at = corners && onSheet(corners);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const [u, v] = at ? at(x + 0.5 + curl * Math.sin(y / 18), y + 0.5) : [-1, -1], inner = hollow && u > 0.04 && u < 0.96 && v > 0.03 && v < 0.97;
      const on = u > 0 && u < 1 && v > 0 && v < 1 && !inner, value = (on ? print(u, v) * paper : table(x, y)) * light(x, y) + grain(x, y) / 3;
      data.set([...(on ? white : colour).map((share) => value * share), 255], i);
    }
  return { width, height, data };
}
const shares = (corners, { width = 240, height = 320 } = {}) => corners.map(([x, y]) => [x / width, y / height]);
// How far the found corners are off, in shares of the picture's height.
const off = (found, truth) => Math.max(...truth.map(([x, y], i) => Math.hypot(found[i][0] - x, found[i][1] - y)));

test("the corners of a receipt on a table are found, also in a shadow, askew or a little beyond the photo", () => {
  const askew = [[70, 60], [175, 78], [160, 262], [52, 240]];
  // seen: where its corners are looked for, if not there where they lie.
  for (const [what, { seen, ...options }] of Object.entries({
    "on planks": { corners: askew },
    "on cloth": { corners: askew, table: cloth },
    "on a table nearly as light, but not white": { corners: askew, table: (x, y) => 215 + 6 * Math.sin(y / 5) },
    "curled along its sides": { corners: askew, curl: 3 },
    "turned the other way": { corners: [[52, 84], [160, 54], [198, 236], [84, 268]] },
    "long and narrow": { corners: [[96, 14], [146, 20], [138, 306], [84, 300]] },
    "across the photo": { corners: [[30, 100], [214, 118], [208, 214], [24, 196]] },
    "grey paper in poor light": { corners: askew, paper: 170, light: (x) => 0.55 + x / 900 },
    "the edge of a shadow across it": { corners: askew, light: (x, y) => (y > 150 + x * 0.3 ? 0.55 : 1) },
    "one corner beyond the photo": { corners: [[60, 40], [232, 60], [246, 280], [70, 270]] },
    "cut off by the photo's edge below": { corners: [[70, 60], [175, 78], [165, 420], [60, 400]], seen: [[70, 60], [175, 78], [168, 320], [62, 320]] },
  })) {
    const found = paperIn(photo(options));
    assert.ok(found, what);
    assert.ok(off(found.corners, shares(seen ?? options.corners)) < 0.015, what + ": " + JSON.stringify(found));
  }
});

test("where no edge is sure nobody is asked", () => {
  for (const [what, options] of Object.entries({
    "a table alone": {},
    "a cloth in the edge of a shadow": { table: cloth, light: (x, y) => (y > 150 + x * 0.3 ? 0.5 : 1) },
    "the light of a window across a board": { table: (x, y) => (Math.abs(y - 160 + x * 0.1) < 50 ? 190 : 85), light: (x, y) => (Math.abs(x - 120 - y * 0.1) < 55 ? 1 : 0.4) },
    "white paper on a white table": { corners: [[70, 60], [175, 78], [160, 262], [52, 240]], table: () => 224, colour: white },
    "a scan, nothing but paper": { corners: [[-30, -40], [270, -30], [280, 360], [-20, 350]] },
    "a light line around a part of the table": { corners: [[70, 60], [175, 78], [160, 262], [52, 240]], hollow: true },
    "a scrap of paper": { corners: [[100, 100], [140, 104], [138, 140], [98, 136]] },
  })) assert.equal(paperIn(photo(options)), null, what);
  // Noise shows a step wherever one looks, along the photo's own border too.
  let last = 1;
  const noise = () => (last = (last * 48271) % 2147483647) % 256;
  for (let i = 0; i < 6; i++) assert.equal(paperIn(photo({ width: 320, height: 240, table: noise })), null, "noise " + i);
  // Whatever its size, a picture is looked at without a complaint.
  for (const [width, height] of [[1, 1], [8, 8], [320, 3], [40, 60]]) assert.equal(paperIn(photo({ width, height })), null, width + " x " + height);
});

test("what lies within the corners stands straight, in the size it was photographed", () => {
  assert.deepEqual(sizeWithin([[0.1, 0.2], [0.6, 0.2], [0.6, 0.7], [0.1, 0.7]], 200, 400), { width: 100, height: 200 });
  assert.deepEqual(sizeWithin([[0, 0], [1, 0], [0.75, 1], [0.25, 1]], 100, 100), { width: 75, height: 103 });
  // Four fields of their own colours, seen askew, from the left and from below.
  const width = 240, height = 320, fields = [[200, 40, 40], [40, 200, 40], [40, 40, 200], [200, 200, 40]];
  for (const [corners, size] of [[[[40, 30], [190, 60], [205, 290], [25, 250]], [169, 225]], [[[30, 20], [210, 90], [210, 230], [30, 300]], [193, 210]], [[[80, 30], [160, 30], [230, 300], [10, 300]], [150, 279]]]) {
    const at = onSheet(corners), data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i += 4) {
        const [u, v] = at(x + 0.5, y + 0.5);
        data.set([...(u > 0 && u < 1 && v > 0 && v < 1 ? fields[(u < 0.3 ? 0 : 1) + (v < 0.4 ? 0 : 2)] : [0, 0, 0]), 255], i);
      }
    const straight = straightened({ width, height, data }, shares(corners)), colour = (u, v) => [...straight.data.subarray((Math.floor(v * straight.height) * straight.width + Math.floor(u * straight.width)) * 4).subarray(0, 4)];
    assert.deepEqual([straight.width, straight.height], size);
    // Up to a point beside each line between two fields, and to the very corners.
    for (const [u, v, field] of [[0.01, 0.01, 0], [0.285, 0.385, 0], [0.315, 0.385, 1], [0.99, 0.01, 1], [0.285, 0.415, 2], [0.01, 0.99, 2], [0.315, 0.415, 3], [0.99, 0.99, 3]])
      assert.deepEqual(colour(u, v), [...fields[field], 255], [corners, u, v].join());
  }
  // A place between two points of the photo is a mixture of both, or slanted lines would show steps.
  const slope = { width: 12, height: 12, data: Uint8ClampedArray.from({ length: 576 }, (_, i) => (i % 4 === 3 ? 255 : 20 * (((i >> 2) % 12) + Math.floor(i / 48)) * 0.5)) };
  const between = straightened(slope, [[1.5, 1.5], [10.5, 1.5], [10.5, 10.5], [1.5, 10.5]].map(([x, y]) => [x / 12, y / 12]));
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) assert.ok(Math.abs(between.data[(y * 9 + x) * 4] - 10 * (x + y + 3)) < 3, [x, y, between.data[(y * 9 + x) * 4]].join());
});

// A straight sheet: each point by its share of dark, the light across it and the colour of that light.
function sheet(dark, light, tint = [1, 1, 1], width = 320, height = 480) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const of = [dark(x, y)].flat(), lit = light(x, y);
      data.set([...tint.map((t, c) => (1 - (of[c] ?? of[0])) * lit * t + grain(x, y) / 6), 255], i);
    }
  return { width, height, data };
}
const at = ({ width, data }, x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];

test("the paper becomes white all over, and pale print stays as readable as it was", () => {
  const black = (x, y) => y % 40 > 30 && x > 40 && x < 200, pale = (x, y) => y % 40 > 30 && x > 220 && x < 300, light = (x, y) => 215 - y / 5 - x / 8;
  const picture = sheet((x, y) => (black(x, y) ? 0.78 : pale(x, y) ? 0.12 : 0), light), lines = [35, 235, 435], before = lines.map((y) => at(picture, 260, y - 10)[0] - at(picture, 260, y)[0]);
  evened(picture);
  for (const [x, y] of [[5, 5], [310, 5], [160, 240], [5, 470], [310, 470], [210, 235]]) assert.ok(Math.min(...at(picture, x, y)) > 240, "blank at " + [x, y] + ": " + at(picture, x, y));
  for (const [i, y] of lines.entries()) {
    assert.ok(Math.max(...at(picture, 120, y)) < 40, "black at " + y + ": " + at(picture, 120, y));
    const darker = 255 - at(picture, 260, y)[0];
    assert.ok(darker > 15 && darker >= before[i] - 5 && darker < 80, "pale at " + y + ": " + at(picture, 260, y) + ", darker by " + before[i] + " before");
  }
});

test("print that has almost faded is still there", () => {
  for (const [share, least] of [[0.05, 7], [0.08, 16]]) {
    const picture = sheet((x, y) => (y % 40 > 30 && x > 40 && x < 280 ? share : 0), (x, y) => 215 - y / 5 - x / 8);
    evened(picture);
    // Over the length of a line, as an eye sees it.
    const along = (y) => Array.from({ length: 200 }, (_, x) => at(picture, 60 + x, y)[0]).reduce((sum, value) => sum + value) / 200;
    for (const y of [35, 235, 435]) assert.ok(along(y - 15) - along(y) > least, share + " at " + y + ": " + (along(y - 15) - along(y)));
  }
});

test("the edge of a shadow goes, and so does the colour of the light", () => {
  const picture = sheet((x, y) => (y % 40 > 30 && x > 40 && x < 280 ? 0.75 : 0), (x, y) => (y > 200 ? 110 : 220), [1, 0.94, 0.82]);
  evened(picture);
  // Next to the edge itself, a line of it may stay.
  for (const y of [5, 100, 180, 222, 300, 470]) assert.ok(Math.min(...at(picture, 20, y)) > 240, "blank at " + y + ": " + at(picture, 20, y));
  for (const y of [75, 155, 275, 435]) assert.ok(Math.max(...at(picture, 160, y)) < 60, "print at " + y + ": " + at(picture, 160, y));
  // A soft one goes without steps, down the paper as across it.
  for (const [what, along] of [["down", (x, y) => y - 240], ["across", (x) => x - 160]]) {
    const soft = sheet(() => 0, (x, y) => 110 + 110 / (1 + Math.exp(along(x, y) / 12)));
    evened(soft);
    let least = 255;
    for (let y = 0; y < 480; y++) for (let x = 0; x < 320; x++) least = Math.min(least, ...at(soft, x, y));
    assert.ok(least > 205, what + ": " + least);
  }
});

test("colours stay: a stamp, and paper that is yellow itself", () => {
  const red = [0.15, 0.75, 0.7], stamped = sheet((x, y) => (x > 100 && x < 200 && y > 200 && y < 230 ? red : [0, 0, 0]), () => 210);
  evened(stamped);
  const [r, g, b] = at(stamped, 150, 215);
  assert.ok(r - g > 100 && r - b > 100, "a red stamp: " + [r, g, b]);
  const copy = sheet((x, y) => (y % 40 > 30 && x > 40 && x < 280 ? 0.75 : 0), () => 220, [1, 0.9, 0.55]);
  evened(copy);
  const yellow = at(copy, 20, 240);
  assert.ok(yellow[0] > 245 && yellow[2] < 200, "yellow paper: " + yellow);
});

test("paper that goes on beyond the photo is blank there", () => {
  // Print up to the photo's edge, where the paper is cut off.
  const cut = sheet((x, y) => (y % 20 > 12 ? 0.8 : 0), () => 180), straight = straightened(cut, [[0, 0], [1.2, 0], [1.2, 1], [0, 1]]);
  assert.equal(straight.width, 384);
  evened(straight);
  for (const y of [16, 56, 96, 456]) {
    assert.ok(Math.max(...at(straight, 300, y)) < 60, "print at " + y + ": " + at(straight, 300, y));
    assert.deepEqual(at(straight, 350, y), [255, 255, 255]);
  }
  for (let i = 3; i < straight.data.length; i += 4) if (straight.data[i] !== 255) assert.fail("a point is transparent");
});
