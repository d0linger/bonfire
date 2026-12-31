// @ts-check
// Where a sheet of paper lies on a photo: its four corners, looked for among
// the straight edges in a small copy of it. Paper is lighter than its table
// all around, by about the same step in the light as in a shadow; that tells
// its sides from the grain of the wood, from lines of print and from the edge
// of a shadow across it.

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray }} Picture */
/** @typedef {[number, number]} Point across and down, as shares of the picture; a little below 0 or above 1 beyond it */
/** @typedef {[Point, Point, Point, Point]} Corners top left, top right, bottom right, bottom left */
/** @typedef {{ light: Float32Array, width: number, height: number }} Lit */
/** @typedef {{ nx: number, ny: number, at: number }} Line nx, ny: towards its lighter side; at: how far on that way from the middle of the picture */
/**
 * turn: which way its lighter side lies. hits: for each level, how many points up to each one show such a step.
 * from, to: the part of it on the photo. run: how long an edge it is without a gap.
 * @typedef {Line & { turn: number, reach: number, hits: Float32Array[], from: number, to: number, run: number }} Edge
 */

// How large a step from dark to light can be. The paper's sides show the same one all around.
const levels = [0.07, 0.14, 0.28, 0.56];
const turns = 180, quarter = turns / 4;
const cos = Float32Array.from({ length: turns }, (_, i) => Math.cos((i * 2 * Math.PI) / turns));
const sin = Float32Array.from({ length: turns }, (_, i) => Math.sin((i * 2 * Math.PI) / turns));

// How light each point is: by its darkest colour, as white has none, and as a logarithm, so that a shadow leaves the
// steps as they are. A dark rim runs around the picture: paper that goes on beyond the photo ends there.
const rim = 6;
/** @param {Picture} image @returns {Lit} */
function lightness({ width: w, height: h, data }) {
  const width = w + 2 * rim, height = h + 2 * rim, values = Float32Array.from({ length: w * h }, (_, i) => Math.log(14 + Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])));
  const some = values.filter((_, i) => i % 16 === 0).sort();
  let light = new Float32Array(width * height).fill(some[Math.floor(some.length / 5)]), soft = light.slice();
  for (let y = 0; y < h; y++) light.set(values.subarray(y * w, (y + 1) * w), (y + rim) * width + rim);
  for (const step of [1, width, 1, width]) {
    for (let i = step; i < light.length - step; i++) soft[i] = (light[i - step] + 2 * light[i] + light[i + step]) / 4;
    [light, soft] = [soft, light];
  }
  return { light, width, height };
}

/** The straight edges a side of the paper could be. @param {Lit} lit @returns {Edge[]} */
function edgesIn(lit) {
  const { light, width, height } = lit, reach = Math.ceil(Math.hypot(width, height) / 2) + 2, row = 2 * reach, cx = (width - 1) / 2, cy = (height - 1) / 2;
  // Each point of an edge votes for the lines through it.
  const votes = new Float32Array(turns * row);
  /** @param {number} i */
  const steep = (i) => Math.hypot(light[i + 1] - light[i - 1], light[i + width] - light[i - width]);
  for (let y = 2; y < height - 2; y++)
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x, dx = light[i + 1] - light[i - 1], dy = light[i + width] - light[i - width], size = Math.hypot(dx, dy);
      if (size < 0.06) continue;
      // Only where the step is steepest, across the edge.
      const across = Math.abs(dx) > Math.abs(dy) ? 1 : width;
      if (steep(i + across) > size || steep(i - across) >= size) continue;
      const main = Math.round((Math.atan2(dy, dx) / (2 * Math.PI)) * turns);
      for (let k = -3; k <= 3; k++) {
        const t = (main + k + turns) % turns;
        votes[t * row + Math.round((x - cx) * cos[t] + (y - cy) * sin[t] + reach)] += Math.min(0.5, size);
      }
    }
  /** @type {{ turn: number, at: number, votes: number }[][]} */
  const peaks = Array.from({ length: 8 }, () => []);
  for (let t = 0; t < turns; t++)
    for (let r = 1; r < row - 1; r++) {
      const sum = votes[t * row + r - 1] + votes[t * row + r] + votes[t * row + r + 1];
      if (sum > 2) peaks[Math.floor((t * 8) / turns)].push({ turn: t, at: r - reach, votes: sum });
    }
  // Each way sends its best ten, or the planks of a table would crowd out the paper.
  return peaks.flatMap((some) => {
    /** @type {Edge[]} */
    const few = [];
    for (const { turn, at } of some.sort((a, b) => b.votes - a.votes)) {
      if (few.length === 40) break;
      if (!few.some((e) => Math.abs(e.turn - turn) <= 4 && Math.abs(e.at - at) <= 4)) few.push(measured(lit, turn, at, reach));
    }
    return few.sort((a, b) => b.run - a.run).slice(0, 10);
  });
}

/** Walks along a line and notes where it is lighter on its one side. @param {Lit} lit @param {number} turn @param {number} at @param {number} reach @returns {Edge} */
function measured({ light, width, height }, turn, at, reach) {
  const nx = cos[turn], ny = sin[turn], cx = (width - 1) / 2 + nx * at, cy = (height - 1) / 2 + ny * at, hits = levels.map(() => new Float32Array(2 * reach + 1));
  /** @param {number} x @param {number} y */
  const value = (x, y) => {
    const u = Math.round(x), v = Math.round(y);
    return u < 0 || v < 0 || u >= width || v >= height ? NaN : light[v * width + u];
  };
  let from = reach, to = -reach, run = 0;
  for (let t = -reach; t < reach; t++) {
    const x = cx - ny * t, y = cy + nx * t;
    for (const hit of hits) hit[t + reach + 1] = hit[t + reach];
    if (x < rim - 1 || y < rim - 1 || x > width - rim || y > height - rim) continue;
    [from, to] = [Math.min(from, t), t];
    let step = 0;
    // Paper curls: its edge may lie a few points off the line.
    for (let off = -2; off <= 2; off++) step = Math.max(step, value(x + nx * (off + 3), y + ny * (off + 3)) - value(x + nx * (off - 3), y + ny * (off - 3)) || 0);
    for (let l = 0; l < levels.length && step > levels[l]; l++) hits[l][t + reach + 1]++;
  }
  // A side of the paper is one long edge, a pattern many short ones in a row; a clear edge counts for more.
  for (const [l, hit] of hits.entries())
    for (let i = from + reach, start = i, gap = 0; i < to + reach; i++) {
      gap = hit[i + 1] > hit[i] ? 0 : gap + 1;
      if (gap > 4) start = i + 1;
      run = Math.max(run, Math.min(50, i + 1 - gap - start) * (1 + l / 2));
    }
  return { nx, ny, at, turn, reach, hits, from, to, run };
}

/** @param {Line} a @param {Line} b @returns {number[] | null} where they meet, from the middle of the picture */
function meeting(a, b) {
  const across = a.nx * b.ny - a.ny * b.nx;
  return Math.abs(across) < 0.2 ? null : [(a.at * b.ny - b.at * a.ny) / across, (b.at * a.nx - a.at * b.nx) / across];
}
/** @param {Edge} e @param {number[]} p how far along the edge a point lies */
const along = (e, p) => p[1] * e.nx - p[0] * e.ny;
/** How much of a part of an edge shows the step; none: what counts where that part is not on the photo. @param {Edge} e @param {number} from @param {number} to @param {number} level @param {number} [none] */
function share(e, from, to, level, none = 0) {
  const a = Math.max(e.from, Math.min(e.to, Math.round(Math.min(from, to)))), b = Math.max(e.from, Math.min(e.to, Math.round(Math.max(from, to))));
  return b > a ? (e.hits[level][b + e.reach] - e.hits[level][a + e.reach]) / (b - a) : none;
}

/** @typedef {{ corners: number[][], level: number, sure: number }} Sheet */
/**
 * What speaks for four edges as the sides of the paper: 1 and more for sure, below 0.8 for a guess.
 * @param {Edge[]} edges @param {number[][]} corners the first two are the ends of the first edge @param {Lit} lit @returns {Sheet | null}
 */
function judged(edges, corners, { width, height }) {
  // The dark rim shows on lines up to 8 points inside the photo: a step is looked for 5 points across, smoothing and rounding carry it further.
  const w = width / 2 - rim, h = height / 2 - rim, beyond = 0.1 * h, close = 8;
  let area = 0, rims = 0;
  for (const [i, [x, y]] of corners.entries()) {
    if (Math.abs(x) > w + beyond || Math.abs(y) > h + beyond) return null;
    const [u, v] = corners[(i + 1) % 4];
    area += (x * v - u * y) / 2 / (width * height);
    // Along its own edge the photo ends, and not the paper for sure.
    if (Math.min(x, u) > w - close || Math.max(x, u) < close - w || Math.min(y, v) > h - close || Math.max(y, v) < close - h) rims++;
  }
  // Too small to be what was photographed.
  if (area < 0.04) return null;
  /** @type {Sheet | null} */
  let best = null;
  for (let level = 0; level < levels.length; level++) {
    let sides = 0, further = 0, bare = 0;
    for (const [i, e] of edges.entries()) {
      const a = along(e, corners[i]), b = along(e, corners[(i + 1) % 4]), side = share(e, a, b, level), way = Math.sign(b - a), tail = way * Math.max(6, Math.abs(b - a) * 0.12);
      if (side < 0.5 || Math.abs(b - a) < 20) return best;
      sides += side / 4;
      // A side ends at its corners. One that goes on there is cut short by something else, such as a shadow's edge.
      further += (share(e, a - tail, a - way * 2, level) + share(e, b + way * 2, b + tail, level)) / 8;
      bare += (2 - share(e, a, a + tail, level, 1) - share(e, b - tail, b, level, 1)) / 8;
    }
    const sure = sides - further * 0.7 - bare * 0.4 - rims ** 2 * 0.14 + level * 0.1 + Math.log2(area) * 0.05 - 0.1;
    if (!best || sure > best.sure) best = { corners, level, sure };
  }
  return best;
}

/** @param {number[]} list */
const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];
/** Whether it is lighter inside than around: paper is mostly blank, a square code is not. @param {Lit} lit @param {Sheet} sheet */
function lighter({ light, width, height }, { corners, level }) {
  /** @type {number[]} */
  const inside = [], /** @type {number[]} */ around = [], [a, b, c, d] = corners;
  /** @param {number[]} list @param {number} x @param {number} y */
  const take = (list, x, y) => {
    const u = Math.round(x + (width - 1) / 2), v = Math.round(y + (height - 1) / 2);
    if (u >= rim && v >= rim && u < width - rim && v < height - rim) list.push(light[v * width + u]);
  };
  for (let i = 1; i < 144; i++) {
    const s = (i % 12) / 12, t = Math.floor(i / 12) / 12;
    /** @param {number} k */
    const mixed = (k) => (a[k] * (1 - s) + b[k] * s) * (1 - t) + (d[k] * (1 - s) + c[k] * s) * t;
    if (s && t) take(inside, mixed(0), mixed(1));
  }
  for (const [i, [x, y]] of corners.entries()) {
    const [u, v] = corners[(i + 1) % 4], length = Math.hypot(u - x, v - y);
    for (let k = 0.05; k < 1; k += 0.05) take(around, x + (u - x) * k + ((v - y) / length) * rim, y + (v - y) * k - ((u - x) / length) * rim);
  }
  return around.length < 8 || middle(inside) - middle(around) > levels[level] * 0.7;
}

/** The line most of the points lie on. @param {number[][]} points @param {number[]} inwards @returns {Line | null} */
function lineThrough(points, inwards) {
  for (let kept = points, round = 0; kept.length > 7; round++) {
    const n = kept.length, mx = kept.reduce((sum, p) => sum + p[0], 0) / n, my = kept.reduce((sum, p) => sum + p[1], 0) / n;
    let xx = 0, xy = 0, yy = 0;
    for (const [x, y] of kept) {
      xx += (x - mx) ** 2;
      xy += (x - mx) * (y - my);
      yy += (y - my) ** 2;
    }
    const angle = Math.atan2(2 * xy, xx - yy) / 2 + Math.PI / 2, way = Math.sign(Math.cos(angle) * inwards[0] + Math.sin(angle) * inwards[1]) || 1;
    const nx = way * Math.cos(angle), ny = way * Math.sin(angle), at = mx * nx + my * ny;
    if (round === 3) return { nx, ny, at };
    // Less and less of what stands out, such as a finger or a folded corner.
    const off = kept.map(([x, y]) => Math.abs(x * nx + y * ny - at)), most = Math.max(0.6, [...off].sort((a, b) => a - b)[Math.floor(n * 0.8)]);
    kept = kept.filter((_, i) => off[i] <= most);
  }
  return null;
}
/** The same sides, each laid through the points where its step is steepest. @param {Lit} lit @param {Sheet} sheet @param {number} reach @returns {number[][]} */
function refined({ light, width, height }, { corners, level }, reach) {
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  /** @param {number} x @param {number} y */
  const value = (x, y) => {
    const u = Math.floor(x), v = Math.floor(y), a = x - u, b = y - v, i = v * width + u;
    return u < 0 || v < 0 || u > width - 2 || v > height - 2 ? NaN : (light[i] * (1 - a) + light[i + 1] * a) * (1 - b) + (light[i + width] * (1 - a) + light[i + width + 1] * a) * b;
  };
  const sides = corners.map(([px, py], i) => {
    const [qx, qy] = corners[(i + 1) % 4], length = Math.hypot(qx - px, qy - py), dx = (qx - px) / length, dy = (qy - py) / length, points = [];
    for (let t = length * 0.03; t <= length * 0.97; t++) {
      let most = levels[level] / 3, at = NaN;
      // Clockwise around the paper, it lies to the right.
      for (let off = -reach; off <= reach; off += 0.5) {
        const x = cx + px + dx * t - dy * off, y = cy + py + dy * t + dx * off, step = value(x - dy, y + dx) - value(x + dy, y - dx);
        if (step > most) [most, at] = [step, off];
      }
      if (!isNaN(at)) points.push([px + dx * t - dy * at, py + dy * t + dx * at]);
    }
    return points.length > length * 0.3 ? lineThrough(points, [-dy, dx]) : null;
  });
  return corners.map((p, i) => {
    const a = sides[(i + 3) % 4], b = sides[i], m = a && b && meeting(a, b);
    return m && Math.hypot(m[0] - p[0], m[1] - p[1]) < Math.max(width, height) * 0.06 ? m : p;
  });
}

/**
 * The corners of the paper on a photo, looked for in a copy of some 320 pixels.
 * @param {Picture} image @param {number} [least] how sure it has to be
 * @returns {{ corners: Corners, sure: number } | null} null where no paper shows, or nothing else than paper
 */
export function paperIn(image, least = 0.8) {
  const lit = lightness(image), edges = edgesIn(lit);
  /** @param {Edge} a @param {Edge} b whether the second side can follow on the first, about a quarter turn further */
  const follows = (a, b) => Math.abs(((b.turn - a.turn + turns) % turns) - quarter) <= quarter * 0.4;
  /** @type {Sheet | null} */
  let best = null;
  for (const [i, a] of edges.entries()) {
    const others = edges.slice(i + 1);
    for (const b of others) {
      const ab = follows(a, b) && meeting(a, b);
      if (!ab) continue;
      for (const c of others) {
        const bc = follows(b, c) && meeting(b, c);
        if (!bc || share(b, along(b, ab), along(b, bc), 0) < 0.5) continue;
        for (const d of others) {
          const cd = follows(c, d) && follows(d, a) && meeting(c, d), da = cd && meeting(d, a);
          const found = da && judged([a, b, c, d], [da, ab, bc, cd], lit);
          if (found && found.sure > (best?.sure ?? -Infinity) && lighter(lit, found)) best = found;
        }
      }
    }
  }
  if (!best || best.sure < least) return null;
  for (const reach of [5, 3]) best.corners = refined(lit, best, reach);
  const corners = best.corners.map(([x, y]) => [(x + lit.width / 2 - rim) / image.width, (y + lit.height / 2 - rim) / image.height]);
  // The first is the one next to the photo's own.
  const first = corners.reduce((at, [x, y], i) => (x + y < corners[at][0] + corners[at][1] ? i : at), 0);
  return { corners: /** @type {Corners} */ ([0, 1, 2, 3].map((i) => corners[(first + i) % 4])), sure: best.sure };
}
