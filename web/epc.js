// The EPC QR code ("Zahlen mit Code", also known as GiroCode) of a SEPA
// credit transfer, as the European Payments Council's guideline EPC069-12
// defines it in version 002: a banking app reads the recipient, IBAN, amount
// and reference from it. The BIC may be left out only within the EEA, so a
// beneficiary account outside it gets no code. The code is
// drawn as a black-and-white PNG, so the PDF and the Word file carry the same
// picture.
import qrcode from "qrcode-generator";

// The IBAN length of each EEA country, from the SWIFT IBAN registry. A SEPA
// country outside the EEA, such as Switzerland, needs the BIC in the code, so
// a country not listed gets no code.
const ibanLengths = {
  AT: 20, BE: 16, BG: 22, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GR: 27,
  HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MT: 31, NL: 18, NO: 15,
  PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24,
};

// An IBAN of a known country and length whose check digits are right: the
// letters count from A = 10, and the number with its first four characters
// moved to the end leaves 1 modulo 97.
export function validIBAN(value) {
  const iban = String(value || "").replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) || iban.length !== ibanLengths[iban.slice(0, 2)]) return false;
  let rest = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) {
    const digits = c >= "A" ? String(c.charCodeAt(0) - 55) : c;
    for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

// The guideline counts characters, so a letter outside the basic plane is one.
const field = (text, limit) =>
  [
    ...String(text || "")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, limit)
    .join("");

// The text a banking app reads, or "" where no valid transfer can be named:
// without a name, with an IBAN that fails its check, or with an amount
// outside 0,01 to 999.999.999,99 euro. The reference travels as unstructured
// remittance information of up to 140 characters; a longer one gets no code,
// so a scanned transfer never carries a shortened reference. The whole text
// may take at most 331 bytes in UTF-8; a longer one gets no code either. The
// letter keeps its bank details in both cases.
export function epcPayload({ name, iban, cents, reference }) {
  const account = String(iban || "").replace(/\s+/g, "").toUpperCase();
  const holder = field(name, 70);
  const amount = Math.round(Number(cents));
  // The reference goes as the letter prints it, inner spaces included; a line
  // break or another control character in it gets no code.
  const remittance = String(reference || "").trim();
  if (/[\p{Cc}\u2028\u2029]/u.test(remittance)) return "";
  if (!holder || !validIBAN(account) || !(amount >= 1 && amount <= 99999999999) || [...remittance].length > 140) return "";
  const lines = [
    "BCD",
    "002",
    "1", // UTF-8
    "SCT",
    "", // BIC
    holder,
    account,
    "EUR" + Math.trunc(amount / 100) + "." + String(amount % 100).padStart(2, "0"),
    "", // purpose code
    "", // structured reference
    remittance,
  ];
  while (lines.at(-1) === "") lines.pop();
  const payload = lines.join("\n");
  return new TextEncoder().encode(payload).length > 331 ? "" : payload;
}

// The modules of the code: rows of booleans, true for dark. The guideline
// asks for error correction level M and at most 331 bytes.
export function epcModules(payload) {
  const qr = qrcode(0, "M");
  // The library takes one byte per character, so the UTF-8 bytes go in as such.
  qr.addData(String.fromCharCode(...new TextEncoder().encode(payload)));
  qr.make();
  const count = qr.getModuleCount();
  return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => qr.isDark(row, col)));
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
function chunk(type, data) {
  const body = [...type].map((c) => c.charCodeAt(0)).concat(Array.from(data));
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}
// A zlib stream of stored blocks: the picture is small, and no compressor is
// needed in the browser or in Node.
function zlibStored(data) {
  const out = [0x78, 0x01];
  for (let at = 0; at < data.length || at === 0; at += 65535) {
    const part = data.subarray(at, at + 65535);
    const last = at + 65535 >= data.length ? 1 : 0;
    out.push(last, part.length & 0xff, part.length >>> 8, ~part.length & 0xff, (~part.length >>> 8) & 0xff);
    for (const byte of part) out.push(byte);
    if (last) break;
  }
  let a = 1,
    b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  out.push(...u32(((b << 16) | a) >>> 0));
  return out;
}

// The code as a one-bit greyscale PNG in base64, scale pixels to a module and
// the four modules of white margin the standard asks for.
export function epcPNG(payload, scale = 4) {
  const modules = epcModules(payload);
  const side = (modules.length + 8) * scale;
  const stride = Math.ceil(side / 8) + 1;
  const raw = new Uint8Array(stride * side);
  for (let y = 0; y < side; y++) {
    const row = Math.floor(y / scale) - 4;
    for (let x = 0; x < side; x++) {
      const col = Math.floor(x / scale) - 4;
      const dark = modules[row]?.[col] === true;
      // In one-bit greyscale a set bit is white.
      if (!dark) raw[y * stride + 1 + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const png = [
    137, 80, 78, 71, 13, 10, 26, 10,
    ...chunk("IHDR", [...u32(side), ...u32(side), 1, 0, 0, 0, 0]),
    ...chunk("IDAT", zlibStored(raw)),
    ...chunk("IEND", []),
  ];
  let text = "";
  for (let i = 0; i < png.length; i += 8192) text += String.fromCharCode(...png.slice(i, i + 8192));
  return btoa(text);
}
