// @ts-check
// A receipt's photo like a scan: what lies around the paper is cut away, the
// paper stands straight, and the light on it is evened out. No rule turns a
// grey into black or white, so a pale print stays as readable as it is.

/** @typedef {import("./paper-edges.js").Picture} Picture */
/** @typedef {import("./paper-edges.js").Corners} Corners */

/** How large the paper within four corners stands straight, in the photo's own pixels. @param {Corners} corners @param {number} width @param {number} height */
export function sizeWithin(corners, width, height) {
  /** @param {number} i @param {number} j */
  const between = (i, j) => Math.hypot((corners[i][0] - corners[j][0]) * width, (corners[i][1] - corners[j][1]) * height);
  return { width: Math.max(1, Math.round((between(0, 1) + between(3, 2)) / 2)), height: Math.max(1, Math.round((between(0, 3) + between(1, 2)) / 2)) };
}

/**
 * Where a point of the straight paper lies on the photo, u across and v down, both from 0 to 1: at start + u · across + v · down,
 * its first two numbers divided by the third, as what is farther away was photographed smaller.
 * @param {Corners} corners @param {number} width @param {number} height
 */
function plane(corners, width, height) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners.map(([x, y]) => [x * width - 0.5, y * height - 0.5]);
  const ax = x1 - x2, bx = x3 - x2, sx = x0 - x1 + x2 - x3, ay = y1 - y2, by = y3 - y2, sy = y0 - y1 + y2 - y3, whole = ax * by - bx * ay || 1;
  const g = (sx * by - bx * sy) / whole, k = (ax * sy - sx * ay) / whole;
  return { across: [x1 - x0 + g * x1, y1 - y0 + g * y1, g], down: [x3 - x0 + k * x3, y3 - y0 + k * y3, k], start: [x0, y0, 1] };
}
/**
 * The paper within four corners as if it had been photographed from straight above.
 * @param {Picture} photo of two points each way at least @param {Corners} corners
 * @returns {{ width: number, height: number, data: Uint8ClampedArray<ArrayBuffer> }}
 */
export function straightened({ width: w, height: h, data }, corners) {
  const { width, height } = sizeWithin(corners, w, h), { across, down, start } = plane(corners, w, h), out = new Uint8ClampedArray(width * height * 4);
  // A hair's breadth within the edge, where the table would show along a curled side.
  const inset = 0.004, stepU = (1 - 2 * inset) / width, stepV = (1 - 2 * inset) / height, dx = across[0] * stepU, dy = across[1] * stepU, df = across[2] * stepU;
  // In parts of a point, 256 each.
  const mostX = (w - 1) * 256 - 1, mostY = (h - 1) * 256 - 1;
  for (let row = 0, at = 0; row < height; row++) {
    const u = inset + stepU / 2, v = inset + stepV * (row + 0.5);
    let x = start[0] + u * across[0] + v * down[0], y = start[1] + u * across[1] + v * down[1], far = start[2] + u * across[2] + v * down[2];
    for (let column = 0; column < width; column++, at += 4, x += dx, y += dy, far += df) {
      const near = 256 / far, px = (x * near) | 0, py = (y * near) | 0, inX = px < 0 ? 0 : px > mostX ? mostX : px, inY = py < 0 ? 0 : py > mostY ? mostY : py;
      // Between its four neighbours.
      const i = ((inY >> 8) * w + (inX >> 8)) * 4, j = i + w * 4, a = inX & 255, b = inY & 255, br = a * b, bl = b * 256 - br, tr = a * 256 - br, tl = 65536 - a * 256 - bl;
      out[at] = (data[i] * tl + data[i + 4] * tr + data[j] * bl + data[j + 4] * br) >> 16;
      out[at + 1] = (data[i + 1] * tl + data[i + 5] * tr + data[j + 1] * bl + data[j + 5] * br) >> 16;
      out[at + 2] = (data[i + 2] * tl + data[i + 6] * tr + data[j + 2] * bl + data[j + 6] * br) >> 16;
      // Paper that goes on beyond the photo is marked: evened() leaves it blank.
      out[at + 3] = px < -256 || py < -256 || px > mostX + 256 || py > mostY + 256 ? 0 : 255;
    }
  }
  return { width, height, data: out };
}

// The light is measured in parts of so many points, by their lightest spot, and looked for around each part so many parts far.
const cell = 16, spot = 4, reach = 3;
/** Of the parts around each, the largest or the smallest value: over the print and back again. @param {Float32Array} grid @param {number} columns @param {(a: number, b: number) => number} pick */
function spread(grid, columns, pick) {
  const rows = grid.length / columns;
  let from = grid;
  for (const [step, length] of [[1, columns], [columns, rows]]) {
    const to = new Float32Array(grid.length);
    for (let i = 0; i < grid.length; i++) {
      const at = step === 1 ? i % columns : Math.floor(i / columns);
      let value = from[i];
      for (let d = Math.max(-reach, -at); d <= Math.min(reach, length - 1 - at); d++) value = pick(value, from[i + d * step]);
      to[i] = value;
    }
    from = to;
  }
  return from;
}

/** How light the blank paper is in each part of the picture, also where there is print on it. @param {Picture} picture */
function paperLight({ width, height, data }) {
  const columns = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  // With room around it, or the paper would be taken for lighter than it is where the light fades towards an edge.
  const wide = columns + 2 * reach, light = new Float32Array(wide * (rows + 2 * reach));
  // The lightest spot of each part is paper, and over a few points their noise is gone.
  for (let top = 0; top < height; top += spot)
    for (let left = 0; left < width; left += spot) {
      const right = Math.min(width, left + spot), bottom = Math.min(height, top + spot);
      let sum = 0;
      for (let y = top; y < bottom; y++)
        for (let i = (y * width + left) * 4, end = (y * width + right) * 4; i < end; i += 4) sum += 77 * data[i] + 151 * data[i + 1] + 28 * data[i + 2];
      const mean = sum / 256 / ((right - left) * (bottom - top)), at = (((top / cell) | 0) + reach) * wide + ((left / cell) | 0) + reach;
      if (mean > light[at]) light[at] = mean;
    }
  // Large print is bridged, while the edge of a shadow stays where it is.
  const closed = spread(spread(light, wide, Math.max), wide, Math.min), paper = Float32Array.from({ length: columns * rows }, (_, i) => closed[(Math.floor(i / columns) + reach) * wide + (i % columns) + reach]);
  // Nothing on paper is that much darker than its lightest part because of a shadow.
  const least = Math.max(1, Float32Array.from(paper).sort()[Math.floor(paper.length * 0.9)] * 0.25);
  return { light: paper.map((value) => Math.max(value, least)), columns, rows };
}
/** The colour of the light, from what is blank. A strong one is the paper's own, as with a carbon copy, and stays. @param {Picture} picture @param {Float32Array} light @param {number} columns */
function tintOf({ width, height, data }, light, columns) {
  const sums = [0, 0, 0];
  for (let y = 4; y < height; y += 9)
    for (let x = 4; x < width; x += 9) {
      const i = (y * width + x) * 4, whole = light[((y / cell) | 0) * columns + ((x / cell) | 0)];
      if (77 * data[i] + 151 * data[i + 1] + 28 * data[i + 2] > whole * 0.85 * 256) for (let c = 0; c < 3; c++) sums[c] += data[i + c] / whole;
    }
  const most = Math.max(...sums);
  return most && Math.min(...sums) / most > 0.72 ? sums.map((sum) => (sum * 3) / (sums[0] + sums[1] + sums[2])) : [1, 1, 1];
}

/** Evens out the light, in place: the paper becomes white all over, and what is on it keeps its share of dark. @param {Picture} picture */
export function evened(picture) {
  const { width, height, data } = picture, { light, columns, rows } = paperLight(picture);
  // From a quarter of the paper's light, which is black print, to just below all of it, which is blank.
  const black = 0.24, range = 0.74, [red, green, blue] = tintOf(picture, light, columns).map((tint) => 255 / range / tint), below = (black / range) * 255;
  // How much each point is lifted lies between its neighbouring parts' measures.
  const lift = light.map((value) => 1 / value), along = new Float32Array(columns);
  for (let y = 0, i = 0; y < height; y++) {
    const at = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5)), upper = Math.floor(at), lower = Math.min(rows - 1, upper + 1), share = at - upper;
    for (let c = 0; c < columns; c++) along[c] = lift[upper * columns + c] * (1 - share) + lift[lower * columns + c] * share;
    for (let part = 0, x = 0; x < width; part++) {
      // From the middle of one part to the middle of the next.
      const end = Math.min(width, part * cell + cell / 2), from = along[Math.max(0, part - 1)], to = along[Math.min(columns - 1, part)], step = (to - from) / cell;
      for (let by = from + step * (x - part * cell + cell / 2 + 0.5); x < end; x++, i += 4, by += step) {
        const blank = data[i + 3] ? 0 : 400;
        data[i] = data[i] * by * red - below + blank;
        data[i + 1] = data[i + 1] * by * green - below + blank;
        data[i + 2] = data[i + 2] * by * blue - below + blank;
        data[i + 3] = 255;
      }
    }
  }
}
