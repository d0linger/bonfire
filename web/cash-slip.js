// Receipt slips for the paper cashbook: two A5 slips on one A4 page, as the
// club's own form has them. Each names the booking's journal number, whether
// cash came in or went out, the amount, the text, the date and a line to sign.
// One printed with its receipts has them below it, on a sheet of its own.
import { jsPDF } from "jspdf";
import { standardFontText } from "./pdf-text.js";
import { pngSize } from "./letter.js";
import { documentDate, inLanguage, tr } from "./document-text.js";

const width = 210,
  half = 148.5,
  left = 15,
  right = 195,
  above = 9;
// The place for a page of a receipt on half a sheet, in millimetres.
export const receiptRoom = { width: 186, height: 134 };

// Splits a text into lines of the given width, at most count of them.
function lines(pdf, text, measure, count) {
  const all = pdf.splitTextToSize(String(text || ""), measure);
  if (all.length <= count) return all;
  const kept = all.slice(0, count);
  kept[count - 1] = kept[count - 1].replace(/.?$/, "…");
  return kept;
}

function slip(pdf, top, item, opts) {
  // The organization's logo, or its name where none was uploaded.
  if (opts.logo) {
    const [w, h] = pngSize(opts.logo);
    if (w && h) {
      const scale = Math.min(90 / w, 30 / h);
      pdf.addImage("data:image/png;base64," + opts.logo, "PNG", left, top + 10, w * scale, h * scale, undefined, "FAST");
    }
  } else if (opts.organization) {
    pdf.setFont("helvetica", "bold").setFontSize(14);
    pdf.text(lines(pdf, opts.organization, 90, 2), left, top + 18);
  }
  // The receipt number.
  pdf.setFont("helvetica", "bold").setFontSize(12);
  pdf.text(tr("Receipt") + ":", 132, top + 21);
  pdf.setLineWidth(0.5).roundedRect(150, top + 13, 45, 12, 2, 2);
  pdf.setFontSize(14).text(String(item.number), 172.5, top + 21.5, { align: "center" });
  // In or out, ticked.
  pdf.setFont("helvetica", "normal").setFontSize(12);
  for (const [row, incoming, label] of [[0, true, "Money into the till"], [1, false, "Money out of the till"]]) {
    const y = top + 52 + row * 11;
    pdf.setLineWidth(0.3).rect(left, y - 4.5, 5.5, 5.5);
    if (incoming === item.incoming) {
      pdf.setLineWidth(0.6).line(left + 1, y - 3.5, left + 4.5, y).line(left + 4.5, y - 3.5, left + 1, y);
    }
    pdf.text(tr(label), left + 9, y);
  }
  // The amount.
  pdf.setFont("helvetica", "bold").text(tr("Amount") + ":", 112, top + 58);
  pdf.setLineWidth(0.5).roundedRect(132, top + 49, 63, 13, 3, 3);
  pdf.setFontSize(14).text(item.amount, 190, top + 58, { align: "right" });
  // What it was for, on the two lines of the form.
  pdf.setFont("helvetica", "normal").setFontSize(11);
  const text = lines(pdf, item.text, right - left, 2);
  for (const [i, y] of [top + 80, top + 92].entries()) {
    if (text[i]) pdf.text(text[i], left, y - 1.5);
    pdf.setLineWidth(0.2).line(left, y, right, y);
  }
  if (item.detail) pdf.setFontSize(9).setTextColor(90).text(lines(pdf, item.detail, right - left, 1), left, top + 98).setTextColor(0);
  // Date and signature.
  pdf.setFontSize(11).text(documentDate(item.date), left, top + 118.5);
  pdf.setLineWidth(0.2).line(left, top + 120, 80, top + 120).line(115, top + 120, right, top + 120);
  pdf.setFontSize(9).text(tr("Date"), left, top + 124.5).text(tr("Signature"), 115, top + 124.5);
}

// A substitute receipt (own-receipt.js) in the place of a page of a receipt: what the booking says, why there is no
// original, and a line to sign. Whom the money went to can be added by hand where the booking names nobody.
function ownSheet(pdf, top, { number, organization, amount, date, payee, purpose, reason }) {
  const from = 70, rule = (y, grey = 205) => pdf.setLineWidth(0.2).setDrawColor(grey).line(left, y, right, y).setDrawColor(0);
  pdf.setFont("helvetica", "bold").setFontSize(16).text(tr("Substitute receipt"), left, top + 8);
  pdf.setFont("helvetica", "normal").setFontSize(11);
  if (number) pdf.text(tr("for receipt No. " + number), right, top + 8, { align: "right" });
  if (organization) pdf.setTextColor(90).text(lines(pdf, organization, right - left, 1), left, top + 15).setTextColor(0);
  let y = top + 20;
  for (const [title, text, count, strong] of [
    ["Amount", amount, 1, true], ["Date", documentDate(date), 1], ["Paid to", payee, 2], ["What for", purpose, 3], ["Why no original", reason, 4],
  ]) {
    rule(y);
    pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(90).text(tr(title), left, y + 6.5).setTextColor(0);
    const told = lines(pdf.setFont("helvetica", strong ? "bold" : "normal").setFontSize(strong ? 13 : 11), text, right - from, count);
    pdf.text(told, from, y + 6.5);
    y += 5 + 5 * Math.max(1, told.length);
  }
  rule(top + 122, 0);
  pdf.setFont("helvetica", "normal").setFontSize(9).text(tr("Signature"), left, top + 126.5).text(tr("Date"), right, top + 126.5, { align: "right" });
}
// It alone, on the upper half of a page.
export function ownReceipt(sheet, language) {
  return inLanguage(language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    pdf.setProperties({ title: [tr("Substitute receipt"), sheet.number].filter(Boolean).join(" ") });
    ownSheet(pdf, above, sheet);
    return pdf.output("blob");
  });
}

// A page of a slip's receipts. It says whose it is, as the sheet may be cut.
function receipt(pdf, top, { number, pages }, i) {
  const page = pages[i], x = (width - receiptRoom.width) / 2;
  if (page?.own) return ownSheet(pdf, top + above, page.own);
  pdf.setFont("helvetica", "normal").setFontSize(8).setTextColor(90);
  pdf.text(tr("Receipt") + " " + number + (pages.length > 1 ? " · " + tr("Page " + (i + 1) + " of " + pages.length) : ""), x, top + above - 2);
  pdf.setTextColor(0);
  if (!page) {
    pdf.setFontSize(11).text(pdf.splitTextToSize(tr("This receipt cannot be shown here. Open it in its booking."), 150), width / 2, top + 65, { align: "center" });
    return;
  }
  const from = (width - page.width) / 2;
  pdf.addImage(page.jpeg, "JPEG", from, top + above, page.width, page.height, undefined, "FAST");
  pdf.setLineWidth(0.15).setDrawColor(150).rect(from, top + above, page.width, page.height).setDrawColor(0);
}

// What stands on each half of the sheets: the slips, two to a sheet, or one and
// its receipt's pages, which go on on the next sheets.
function halves(slips) {
  const all = [];
  for (const item of slips) {
    const pages = item.pages || [], sheet = () => all.length % 2 && all.push(null);
    if (pages.length) sheet();
    all.push((pdf, top, opts) => slip(pdf, top, item, opts), ...pages.map((_, i) => (pdf, top) => receipt(pdf, top, item, i)));
    if (pages.length) sheet();
  }
  return all;
}

// slips: [{ number, incoming, amount, text, detail, date, pages }]; pages are
// those of its receipts, [{ jpeg, width, height }] in millimetres and within
// receiptRoom, { own } for a substitute receipt, null for one that could not be drawn.
export function cashSlips(slips, opts = {}) {
  return inLanguage(opts.language, () => {
    const pdf = standardFontText(new jsPDF({ unit: "mm", format: "a4", compress: true }));
    pdf.setProperties({ title: tr("Receipt slips") });
    halves(slips).forEach((draw, i) => {
      if (i && i % 2 === 0) pdf.addPage();
      draw?.(pdf, i % 2 ? half : 0, opts);
      // The cut between the two halves of a page.
      if (i % 2 === 0) {
        pdf.setLineDashPattern([2, 2], 0).setLineWidth(0.1).setDrawColor(150).line(0, half, width, half);
        pdf.setLineDashPattern([], 0).setDrawColor(0);
      }
    });
    return pdf.output("blob");
  });
}
