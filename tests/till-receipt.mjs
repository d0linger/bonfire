// An invented till receipt: the text of the code every till in Austria prints
// on its receipts (web/receipt-code.js), and a photo of one lying on a table.
import qrcode from "qrcode-generator";
import sharp from "sharp";

export const tillText = ({ till = "KASSE-01", number = "48213", at = "2026-12-29T17:42:08", sums = ["51,40", "17,90", "0,00", "0,00", "0,00"], rest = ["bwWtDYMcIVU=", "e439c5bb", "FKOobPU35pg=", "zKRoHAn90G5q7bjTPIWOdy4WDM29W4RD+57/Aa=="], begins = "R1-AT1" } = {}) =>
  ["", begins, till, number, at, ...sums, ...rest].join("_");

/** @param {string} text */
export function squares(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr;
}
function drawn(text, x, y, size) {
  const qr = squares(text), n = qr.getModuleCount(), side = size / n;
  let path = "";
  for (let row = 0; row < n; row++)
    for (let column = 0; column < n; column++) if (qr.isDark(row, column)) path += "M" + (x + column * side).toFixed(2) + " " + (y + row * side).toFixed(2) + "h" + side.toFixed(2) + "v" + side.toFixed(2) + "h-" + side.toFixed(2) + "z";
  return '<path fill="#2b2b2b" d="' + path + '"/>';
}
/**
 * The photo of a receipt, somewhat askew on a wooden table.
 * @param {{ code?: string, shop?: string, name?: string, turn?: number }} receipt code: the text of its code; none without. shop: that of another code beside it
 */
export async function tillPhoto({ code = "", shop = "", name = "till.jpg", turn = 4 } = {}) {
  let lines = "";
  for (let i = 0; i < 16; i++) lines += '<rect x="430" y="' + (260 + i * 46) + '" width="' + (300 + ((i * 97) % 320)) + '" height="16" fill="#55524e"/>';
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="2000"><rect width="1500" height="2000" fill="#7a5f49"/><g transform="rotate(' + turn + ' 750 1000)">' +
    '<rect x="350" y="150" width="800" height="1700" fill="#f1efea"/>' + lines + (code && drawn(code, 420, 1130, 420)) + (shop && drawn(shop, 890, 1220, 200)) + "</g></svg>";
  return { name, mimeType: "image/jpeg", buffer: await sharp(Buffer.from(picture)).jpeg({ quality: 88 }).toBuffer() };
}
