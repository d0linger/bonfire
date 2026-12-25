// What a phone writes into a photo beside the picture, such as the place it
// was taken, is left out of a stored receipt; the picture stays bit for bit.
import test from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { barePicture } from "../web/photo.js";

const place = {
  IFD0: { Make: "Invented camera", ImageDescription: "Kitchen table" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "48/1 12/1 3000/100", GPSLongitudeRef: "E", GPSLongitude: "16/1 22/1 1500/100" },
};
const picture = (width = 90, height = 60) =>
  sharp({ create: { width, height, channels: 3, background: "#d8c8a0" } }).composite([
    { input: Buffer.from('<svg width="' + width + '" height="' + height + '"><path d="M4 4h40v9H4z" fill="#223"/><circle cx="60" cy="40" r="12" fill="#b33"/></svg>') },
  ]);
const bare = (bytes) => {
  const parts = barePicture(new Uint8Array(bytes));
  return parts && Buffer.concat(parts);
};
const pixels = (bytes) => sharp(bytes).rotate().raw().toBuffer();

test("a JPEG keeps its picture, its colours and how it stands, and loses the rest", async () => {
  for (const orientation of [1, 3, 6, 8]) {
    const taken = await picture()
      .withExif(place)
      .withMetadata({ orientation, icc: "p3" })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><place>Invented lane 1</place></x:xmpmeta>')
      .jpeg({ quality: 90, progressive: orientation > 3 })
      .toBuffer();
    // A second picture and a note after the end, as phones add them.
    const file = Buffer.concat([taken, taken, Buffer.from("SEFH Invented lane 1")]);
    const before = await sharp(taken).metadata();
    assert.ok(before.exif && before.xmp && before.icc, "The sample carries no metadata.");
    assert.ok(file.includes("Kitchen table") && file.includes("Invented lane"));
    const out = bare(file), after = await sharp(out).metadata();
    assert.equal(out.includes("Kitchen table") || out.includes("Invented") || out.includes("GPS"), false);
    assert.equal(after.xmp, undefined);
    assert.equal(after.orientation ?? 1, orientation);
    assert.ok(orientation === 1 ? !after.exif : after.exif.length < 40, "More than the orientation is left.");
    assert.deepEqual(after.icc, before.icc);
    assert.ok(out.length < taken.length);
    assert.deepEqual(await pixels(out), await pixels(taken));
    // Nothing is left to remove the second time.
    assert.deepEqual(bare(out), out);
  }
});

test("a JPEG in print colours and one of noise keep their picture, and one cut off what arrived", async () => {
  const print = await picture().toColourspace("cmyk").withExif(place).jpeg().toBuffer();
  assert.deepEqual(await sharp(bare(print)).raw().toBuffer(), await sharp(print).raw().toBuffer());
  const noise = await sharp(Buffer.from(Array.from({ length: 300 * 200 * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: 300, height: 200, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
  assert.deepEqual(await pixels(bare(noise)), await pixels(noise));
  // Cut off, as by a broken transfer, the part received stays readable.
  const cut = bare(noise.subarray(0, noise.length - 200));
  assert.deepEqual([...cut.subarray(-2)], [0xff, 0xd9]);
  assert.equal((await sharp(cut, { failOn: "none" }).metadata()).width, 300);
});

test("a JPEG keeps its restart markers, also those after fill bytes", async () => {
  // Two grey blocks, each a byte of data, by the shortest tables there are.
  const table = (kind) => "ffc4 0014 " + kind + "01" + "00".repeat(15) + "00";
  const head = "ffd8 ffdb 0043 00" + "01".repeat(64) + "ffc0 000b 08 0008 0010 01 01 11 00" + table("00") + table("10") + "ffdd 0004 0001";
  const note = "fffe 0006 4e6f7465";
  for (const restart of ["ffd0", "ffffd0", "ffffffffd0"]) {
    const file = (more) => Buffer.from((head + more + "ffda 0008 01 01 00 00 3f 00 3f" + restart + "3f ffd9").replaceAll(" ", ""), "hex");
    assert.deepEqual(bare(file(note)), file(""));
    assert.deepEqual(await sharp(bare(file(note)), { failOn: "warning" }).greyscale().raw().toBuffer(), Buffer.alloc(16 * 8, 128));
  }
});

test("a JPEG keeps the density of its points and loses the small picture beside it", async () => {
  const plain = bare(await picture().jpeg().toBuffer());
  // 300 points an inch, beside them a picture of two by two points.
  const file = (small) =>
    Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe0, 0, 16 + small.length, ...Buffer.from("JFIF\0"), 1, 1, 1, 1, 44, 1, 44, ...(small ? [2, 2] : [0, 0])]), Buffer.from(small), plain.subarray(2)]);
  assert.equal((await sharp(file("cut away now"), { failOn: "warning" }).metadata()).density, 300);
  assert.deepEqual(bare(file("cut away now")), file(""));
});

test("a PNG keeps its picture and transparency, and loses its texts", async () => {
  const taken = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 10, g: 200, b: 90, alpha: 0.4 } } })
    .withExif(place)
    .png()
    .toBuffer();
  assert.ok((await sharp(taken).metadata()).exif, "The sample carries no metadata.");
  const text = Buffer.from("Comment\0Invented lane 1"), chunk = Buffer.alloc(12 + text.length);
  chunk.writeUInt32BE(text.length, 0);
  chunk.write("tEXt", 4);
  text.copy(chunk, 8);
  const file = Buffer.concat([taken.subarray(0, 33), chunk, taken.subarray(33), Buffer.from("after the end")]);
  const out = bare(file);
  assert.equal(out.includes("Invented") || out.includes("after the end") || out.includes("eXIf"), false);
  assert.deepEqual(await sharp(out).ensureAlpha().raw().toBuffer(), await sharp(taken).ensureAlpha().raw().toBuffer());
});

test("a PNG says how it stands, and nothing else of its Exif data", async () => {
  for (const orientation of [1, 3, 6, 8]) {
    const taken = await picture().withExif(place).withMetadata({ orientation }).png().toBuffer();
    assert.ok(taken.includes("Kitchen table"), "The sample carries no metadata.");
    const out = bare(taken), at = out.indexOf("eXIf"), after = await sharp(out).metadata();
    assert.equal(after.orientation ?? 1, orientation);
    assert.equal(at < 0, orientation === 1);
    assert.equal(out.includes("Kitchen table") || out.includes("Invented"), false);
    if (at > 0) {
      assert.equal(out.readUInt32BE(at - 4), 26);
      assert.equal(out.readUInt32BE(at + 30), crc32(out.subarray(at, at + 30)), "The chunk's checksum is wrong.");
    }
    assert.deepEqual(await pixels(out), await pixels(taken));
    assert.deepEqual(bare(out), out);
  }
});

test("a file that is no whole JPEG or PNG is left to the usual check", () => {
  for (const bytes of [[], [255, 216, 255], [255, 216, 255, 224, 0, 1, 0, 0], [255, 216, 255, 224, 255, 255, 0, 0], [255, 216, 255, 225, 0, 2, 69, 120, 105, 102, 0, 0],
    [255, 216, 255, 217, 0, 0, 0, 0],
    [137, 80, 78, 71, 13, 10, 26, 10], [137, 80, 78, 71, 13, 10, 26, 10, 255, 255, 255, 255, 73, 72, 68, 82, 0, 0, 0, 0], [37, 80, 68, 70, 45, 49], [82, 73, 70, 70]])
    assert.equal(barePicture(new Uint8Array(bytes)), null, JSON.stringify(bytes));
});
