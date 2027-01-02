// @ts-check
import { auditSummary } from "./cash-audit.js";
import { eventResultRows, eventStatementSummary } from "./domain.js";
import { guestPoster, guestSheets } from "./guest-sheets.js";
import { wordFiles } from "./word-profile.js";
import { invoiceReference, exportContext } from "./context.js";
import { currentOriginal, invoiceAgrees, invoicedCents } from "./documents.js";
import { t8, t9, t10 } from "bonfire:validators";
import { tablesFor, renderTables } from "./layouts.js";
import { addCarlito, headingFits, letterFace, letterTables, numberMark, renderLetter } from "./letter.js";
import { letterFonts } from "./letter-fonts.js";
import { renderRequests, requestTables } from "./request-letter.js";
import { letterTitles } from "./letter-texts.js";
import { lineCents } from "./positions.js";
// The general cashbook carries the name the application gave it; documents
// print that name in their own language, a name of one's own as written.
const printedWorkspace = (event) => (event.General && event.Name === "General cashbook" ? tr("General cashbook") : event.Name);
// What the tables of a report tell about the workspace itself.
const workspaceFacts = (s) => ({
  workspaceName: printedWorkspace(s.event),
  general: s.event.General,
  starts: s.event.Starts,
  ends: s.event.Ends,
  closed: s.closed,
  closingNote: s.closed ? s.closingNote || "" : "",
  cashAudit: auditSummary(s, documentDate),
  accounts: s.event.Accounts,
  pending: s.pending,
  conflicts: s.conflicts.length,
  assignments: s.event.General ? s.assignments : undefined,
});
import { fillBackground } from "./lfk.js";
import { mergeText } from "./templates.js";
import { jsPDF } from "jspdf";
import { standardFontText } from "./pdf-text.js";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  PageOrientation,
  Table,
  TableRow,
  TableCell,
  WidthType,
  HeightRule,
  AlignmentType,
} from "docx";
import { financialLabel, denom, eur, laterDay, standingBalances, summary, types, today } from "./domain.js";
import contracts from "./contracts.json" with { type: "json" };
import { logoProfiles, profileHeading, profiles, profileID } from "./export-profiles.js";
export { profiles, profileID };
export { background } from "./lfk.js";
export { cashSlips, ownReceipt, receiptRoom } from "./cash-slip.js";
export { joinedOriginals, joinedPDF } from "./page-pdf.js";
export { assemblyReport, auditProtocol, cashReport, packageContents } from "./cash-report.js";
export { eventFolder } from "./event-folder.js";
export { assemblySheet, bookingSheet, lossSheet, yearlyReport } from "./report-sheet.js";
const fmt = (value) => (value == null ? tr("Outstanding") : String(value));
import { pricesAt } from "./price-history.js";
import { documentDate, inLanguage, interfaceLanguage, tr } from "./document-text.js";
import { verbatim } from "./i18n.js";
// A document is built in the language of the interface it is made in, or in
// the one its request names, as the server does for an original.
export function snapshot(index, s, rows, opts) {
  const language = ["de", "en"].includes(opts.language) ? opts.language : interfaceLanguage();
  const result = inLanguage(language, () => build(index, s, rows, opts));
  result.language = language;
  return result;
}
// The day a numbered document is dated: the date chosen for it, otherwise
// the date of the booking it is about, as an invoice carries its claim's date.
const isoDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "");
export function documentDay(index, opts, booking) {
  // A payment reminder is written on the day it is sent.
  if (index === 13) return isoDay(opts.date) || today();
  if (![0, 1, 2, 11, 12].includes(index)) return today();
  // As on the server: a booking dated ahead gives today.
  const booked = isoDay(booking?.Date);
  return isoDay(opts.date) || (booked && booked <= today() ? booked : today());
}
function build(index, s, rows, opts) {
  // The event statement counts the cashbook bookings assigned to the event,
  // or the result of its settlement sheet.
  if (index === 8) rows = [...rows, ...eventResultRows(s)];
  if (index >= 3 && index <= 5) {
    rows = pricesAt(rows, s.priceHistory, opts.priceVersion).filter(
      (r) => r.Kind !== "price" || r.Data.Status === "Freigegeben",
    );
  }
  const chosen = rows.find((r) => r.ID === opts.subject);
  const v = chosen?.Data || {};
  const day = documentDay(index, opts, v);
  if (index === 13) return paymentReminder(s, rows, chosen, day, opts);
  if (index === 14) return sponsorRequest(s, rows, day, opts);
  if (index === 11 || index === 12) {
    if (chosen?.Kind !== (index === 11 ? "payment" : "donation"))
      throw Error("Choose the corresponding payment.");
    const org = rows.find((r) => r.Kind === "organization")?.Data;
    const recipient = rows.find(
      (r) =>
        r.Kind === "contact" &&
        r.ID ===
          (opts.recipient ||
            v.Contact ||
            rows.find((p) => p.ID === v.Reference)?.Data.Contact),
    )?.Data;
    if (opts.number) requireAddresses(org, recipient);
    if (index === 12) {
      const result = {
        index,
        profile: profileID(index),
        title: letterTitles[12],
        width: 210,
        height: 297,
        organization: org?.Label || tr("Fire brigade"),
        event: s.event.Name,
        subject: chosen.ID,
        date: day,
        number: opts.number || null,
        status: tr(opts.number ? "Original" : "Working copy"),
        font: "carlito",
        margin: 25,
        lines: [],
        context: {},
        receivedCents: v.Amount,
        note: "",
        footer: "",
      };
      // The confirmation's template may bring its own logo.
      const own = (opts.version === "draft" ? s.drafts?.[profileID(12)] : null) ||
        (s.pinnedTemplates || rows).find((r) => r.Kind === "template" && r.Data.Reference === profileID(12))?.Data;
      result.tables = letterTables(12, result, rows, chosen.ID, {
        logo: own?.File || "",
        recipient: opts.recipient,
        workspaceName: printedWorkspace(s.event),
        general: s.event.General,
      });
      return result;
    }
    return {
      index,
      profile: profileID(index),
      title: tr("Payment confirmation"),
      width: 210,
      height: 297,
      organization: org?.Label || tr("Fire brigade"),
      event: s.event.Name,
      subject: chosen.ID,
      date: day,
      number: opts.number || null,
      status: tr(opts.number ? "Original" : "Working copy"),
      font: "helvetica",
      margin: 20,
      lines: [],
      context: {},
      receivedCents: v.Amount,
      tables: {
        letter: true,
        senderAddress: String(org?.Address || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", "),
        address: [
          recipient?.Label,
          ...(recipient?.Address || "").split(/\r?\n/),
        ].filter(Boolean),
        meta: [documentDate(day), opts.number ? tr("Receipt " + opts.number) : tr("Preview")],
        intro: tr("We acknowledge receipt of " + eur(v.Amount) + "."),
        blocks: [
          {
            headers: ["Date", "Payment method", "Payment reference", "Received"].map(tr),
            widths: [30, 32, 76, 32],
            rows: [[documentDate(v.Date), tr(financialLabel(v.Method) || "—"), v.Label, eur(v.Amount)]],
          },
        ],
        after: [org?.Label || tr("Fire brigade")],
      },
    };
  }
  const { tpl, config } = templateOf(index, s, rows, opts);
  const org = rows.find((r) => r.Kind === "organization")?.Data;
  // A template of a document with the logo may bring its own PNG logo.
  const ownLogo = logoProfiles.includes(index) ? config.File || "" : "";
  const title = index in letterTitles ? letterHeading(index, config.Label) : profileHeading(index, config.Label, tr);
  const [width, height] =
    index === 2
      ? [148, 105]
      : // The guest price list is A4 unless Letter is chosen.
        index === 5 &&
          (opts.paper === "Profil" || !opts.paper
            ? config.Fields?.paper
            : opts.paper) === "Letter"
        ? [215.9, 279.4]
        : index === 10
          ? [297, 210]
          : [210, 297];
  const lines = [];
  const priceCards = [];
  const add = (...parts) => lines.push(parts.map(fmt).join("   "));
  const data = opts.bar ? rows.filter((r) => r.Data.Bar === opts.bar) : rows;
  const money = index === 8 ? eventStatementSummary(data) : summary(data);
  const recipientID =
    index === 1
      ? rows.find((r) => r.ID === v.Reference)?.Data.Contact || v.Contact
      : v.Contact;
  const contact = rows.find((r) => r.ID === recipientID)?.Data;
  if (index <= 2 || index === 6) {
    if (!chosen) throw Error("Choose the related transaction.");
    const allowed =
      index === 0 ? ["sponsorship"] : index === 1 ? ["payment"] : index === 6 ? ["donation", "sponsorship"] : ["donation"];
    if (!allowed.includes(chosen.Kind))
      throw Error("The transaction does not match the selected document.");
    if (opts.number) requireAddresses(org, contact);
    if (org?.Address) add(org.Address);
    add(contact?.Label || tr(v.Status === "Anonym" ? "Anonymous" : "Donor details pending"));
    if (contact?.Address) add(contact.Address);
    add(v.Label);
    add(tr(index === 0 ? "Invoice amount" : "Received"), eur(v.Amount));
    add(tr("Date"), documentDate(v.Date));
    if (index === 0) {
      for (const l of v.Lines || [])
        add(
          l.Description,
          String(l.QuantityMilli / 1000) + " × " + eur(l.UnitCents),
          eur(lineCents(l)),
        );
      if (
        opts.number &&
        (!org.Fields?.IBAN || !org.Fields?.holder || !org.Fields?.legal)
      )
        // Due date and service period are printed when given; the invoices
        // the brigade issues carry neither.
        throw Error("Enter the account details and legal text before issuing the invoice.");
      if (v.Fields?.service) add(tr("Service"), v.Fields.service);
      if (v.Fields?.due) add(tr("Due on"), documentDate(v.Fields.due));
      if (org?.Fields?.IBAN) add(org.Fields.holder, org.Fields.IBAN);
      if (org?.Fields?.legal) add(org.Fields.legal);
      const paid = rows
        .filter((r) => r.Kind === "payment" && r.Data.Reference === chosen.ID)
        .reduce((n, r) => n + r.Data.Amount, 0);
      add(tr("Already paid"), eur(paid));
      add(tr("Outstanding"), eur(v.Amount - paid));
      if (paid < v.Amount)
        add(tr("Payment reference"), invoiceReference(v, opts.number));
    }
    if (index === 1) {
      const parent = rows.find((r) => r.ID === v.Reference);
      if (!parent) throw Error("Choose the receivable the payment belongs to.");
      if (opts.number && !org.Fields?.legal)
        throw Error("Enter the approved legal text for the cash receipt.");
      const paid = rows
        .filter((r) => r.Kind === "payment" && r.Data.Reference === v.Reference)
        .reduce((n, r) => n + r.Data.Amount, 0);
      add(tr("Cash received"), eur(v.Amount));
      add(tr("Remaining"), eur(parent.Data.Amount - paid));
    }
    if (index === 2 && opts.number && !config.File)
      throw Error("Add the approved LFK print background.");
    if (
      index === 2 &&
      opts.number &&
      (!org?.Fields?.donationLegal || !contact?.Fields?.birth || !v.Reference)
    )
      throw Error(
        "Enter the approved receipt text, donor details and collection.",
      );
    if (index === 2 && s.donorAccess && contact?.Fields?.birth)
      add(tr("Date of birth"), documentDate(contact.Fields.birth));
    if (index === 2 && org?.Fields?.donationLegal)
      add(org.Fields.donationLegal);
    if (index === 2) add(tr("Collection"), v.Reference || tr("Unrecorded"));
    if (index === 6) add(tr("Thank you for your support."));
  } else if (index >= 3 && index <= 5) {
    const prices = rows.filter(
      (r) =>
        r.Kind === "price" &&
        (index === 5 ||
          r.Data.Category === (index === 3 ? "Getränk" : "Essen")),
    );
    if (!prices.length)
      throw Error("Approve event prices before generating a price list.");
    for (const r of prices) {
      // As on the original cards: "Bier/Radler 0,5".
      const label = [r.Data.Label, r.Data.Variant, r.Data.Unit].filter(Boolean).join(" ");
      const price = eur(r.Data.Amount);
      priceCards.push([label, price]);
      add(label, price);
    }
  } else if (index === 7) {
    if (chosen && !["count", "plan"].includes(chosen.Kind))
      throw Error("Select a cash count or change float plan.");
    add(
      tr(
        chosen
          ? chosen.Kind === "plan"
            ? "Plan"
            : "Recorded count"
          : "Blank cash count",
      ),
    );
    if (chosen)
      add(
        v.Fields?.countScope === "all" ? tr("All wallets") : v.Wallet,
        tr(financialLabel(v.Phase)),
      );
    if (!chosen || v.Pieces)
      for (const d of denom)
        add(eur(d), chosen ? String(v.Pieces[String(d)] ?? 0) : "________");
    if (chosen) add(tr("Total"), eur(v.Amount));
  } else if (index === 8) {
    add(opts.bar ? tr("Bar " + verbatim(opts.bar)) : tr("Whole event"));
    add(tr("Recorded income"), eur(money.receipts));
    add(tr("Direct costs"), eur(money.costs));
    add(tr("Net result from recorded entries"), eur(money.result));
  } else if (index === 9) {
    add(tr("Workspace"), tr(s.closed ? "Closed" : "Open"));
    if (s.closed && s.closingNote) add(tr("Closing note"), s.closingNote);
    add(tr(s.event.General ? "Cash audit" : "Independent review"), tr(auditSummary(s, documentDate) || "Not recorded"));
    const balances = standingBalances(rows, s.event.Accounts), actuals = balances.filter((r) => r.Kind === "actual");
    add(tr("Opening balance"), eur(balances.find((r) => r.Kind === "opening")?.Data.Amount));
    add(tr("Result after paid costs"), eur(money.ear));
    if (!actuals.length) add(tr("Actual balance"), tr("Outstanding"));
    for (const a of actuals)
      add(a.Data.Account || tr("Total balance"), eur(a.Data.Amount));
    add(tr("Unresolved conflicts"), s.conflicts.length);
  } else {
    for (const r of data.filter((r) =>
      [
        "income",
        "expense",
        "transfer",
        "outlay",
        "reimbursement",
        "donation",
        "payment",
        "card",
        "fee",
        "payout",
        "presale",
        "attachment",
      ].includes(r.Kind),
    ))
      add(
        documentDate(r.Data.Date),
        tr(types[r.Kind]),
        r.Data.Label,
        r.Data.Amount == null ? "" : eur(r.Data.Amount),
      );
  }
  const versionID =
    profileID(index) +
    "@" +
    (opts.version === "draft" ? "entwurf" : (tpl?.Revision ?? "standard"));
  const copies = Math.min(index === 3 ? 3 : 7, Math.max(1, Math.trunc(Number(config.Fields?.copies)) || (index === 3 ? 3 : 7)));
  const context = exportContext(index, s, rows, {
    copies,
    ...opts,
    date: day,
    title,
    versionID,
  });
  const validate = { 7: t8, 8: t9, 9: t10 }[index];
  if (validate && !validate(context))
    throw Error(
      "Incomplete export data: " +
        validate.errors.map((e) => e.instancePath + " " + e.message).join(", "),
    );
  const result = {
    lfk:
      index === 2 && config.File
        ? {
            file: config.File,
            values: [
              eur(v.Amount),
              opts.number || tr("Draft"),
              [org?.Label, org?.Address].filter(Boolean).join(", "),
              [contact?.Label, contact?.Address].filter(Boolean).join(", "),
              s.donorAccess && contact?.Fields?.birth ? documentDate(contact.Fields.birth) : "",
              // The place of letters before the date, as the form's field asks;
              // a place too long for the field leaves the date alone.
              [[org?.Fields?.place?.trim(), documentDate(day)].filter(Boolean).join(", "), documentDate(day)],
            ],
          }
        : null,
    profile: profileID(index),
    index,
    width,
    height,
    title,
    organization: org?.Label || opts.organization || tr("Fire brigade"),
    event: s.event.General ? tr("General cashbook") : s.event.Name,
    date: day,
    number: opts.number || null,
    status: tr(opts.number ? "Original" : "Working copy"),
    subject: chosen?.ID || null,
    templateVersion: tpl?.Revision ?? 0,
    templateVersionID: versionID,
    // Letters, price cards and the guest poster are set in Calibri (Carlito)
    // as their originals, unless the template chooses another face.
    font: config.Fields?.font || (index in letterTitles || [3, 4, 5].includes(index) ? "carlito" : "helvetica"),
    logo: index === 5 ? ownLogo || org?.File || "" : "",
    margin: Math.max(8, Math.min(35, Number(config.Fields?.margin) || 15)),
    layoutMargin: config.Fields?.margin
      ? Math.max(8, Math.min(35, Number(config.Fields.margin) || 15))
      : null,
    footer: config.Fields?.footer || "",
    wordLayout: index === 6 ? config.File || null : null,
    cardHeader: config.Fields?.header || printedWorkspace(s.event),
    guestCopies: index === 5 && Number(opts.guestCopies) === 2 ? 2 : 1,
    copies,
    priceCards,
    firstColumn: Math.min(
      75,
      Math.max(40, Number(config.Fields?.firstColumn) || 60),
    ),
    note: mergeText(config.Note, context),
    context: Object.fromEntries(
      [...contracts[index].required, ...(contracts[index].optional || [])].map(
        (key) => [key, context[key] ?? null],
      ),
    ),
    lines,
  };
  result.tables = tablesFor(index, result, rows, opts.subject, {
    ...opts,
    logo: ownLogo,
    ...workspaceFacts(s),
  });
  return result;
}
// An original names who sends it and who gets it. What is missing says whose
// it is, as each is entered elsewhere.
function requireAddresses(org, recipient) {
  if (!org?.Label || !org.Address) throw Error("Enter the organization's name and address before issuing the original.");
  if (!recipient?.Label || !recipient.Address) throw Error("Enter the recipient's name and address before issuing the original.");
}
// The template a document follows: the approved one, or the draft being edited.
function templateOf(index, s, rows, opts) {
  const tpl = (s.pinnedTemplates || rows).find((r) => r.Kind === "template" && r.Data.Reference === profileID(index));
  return { tpl, config: (opts.version === "draft" ? s.drafts?.[profileID(index)] : null) || tpl?.Data || {} };
}
// A letter that asks one of last year's sponsors again. Who they are and what
// they gave comes with the request, as last year's books are not open here.
function sponsorRequest(s, rows, day, opts) {
  const asked = opts.asked?.find((x) => x.id === opts.subject);
  if (!asked) throw Error("Choose at least one sponsor.");
  if (opts.until && opts.until < day) throw Error("The day to reply by is in the past.");
  const { tpl, config } = templateOf(14, s, rows, opts);
  const organization = rows.find((r) => r.Kind === "organization")?.Data, contact = rows.find((r) => r.Kind === "contact" && r.ID === asked.id)?.Data;
  const title = letterHeading(14, config.Label);
  const context = {
    ...exportContext(14, s, rows, { date: day, title }),
    "event.name": opts.occasion?.Name || printedWorkspace(s.event),
    "recipient.display_name": contact?.Label, "recipient.address": contact?.Address, "recipient.salutation": contact?.Fields?.salutation,
  };
  const letter = { date: day, title, note: mergeText(config.Note, context), footer: config.Fields?.footer || "" };
  return {
    ...letter,
    index: 14,
    profile: profileID(14),
    width: 210,
    height: 297,
    subject: asked.id,
    number: null,
    templateVersion: tpl?.Revision ?? 0,
    font: letterFace(config.Fields?.font),
    tables: requestTables(letter, { organization, contact, gifts: asked.gifts, until: opts.until, occasion: opts.occasion }),
  };
}
// Several letters in one PDF and one Word file.
export const requestLetters = async (snaps) => renderRequests(snaps, snaps[0].font === "carlito" ? await letterFonts() : null);
// The days a payment reminder gives to pay.
const reminderDays = 14;
// The payment reference an issued invoice printed, from its archived snapshot:
// the claim's own field may have changed since.
function printedReference(invoice) {
  try {
    const reference = JSON.parse(invoice.row.Data.Note || "{}").context?.["payment.reference"];
    return typeof reference === "string" ? reference.trim() : "";
  } catch {
    return "";
  }
}
// A payment reminder for a sponsorship invoice that is not paid in full: it
// names the invoice in force by number and date, what came in since and the
// amount still open, and asks for the transfer with the invoice's payment
// reference and a new due date.
function paymentReminder(s, rows, chosen, day, opts) {
  const v = chosen?.Data || {};
  if (chosen?.Kind !== "sponsorship") throw Error("Choose an open sponsorship invoice.");
  if (v.Fields?.pledge === "Zurückgezogen") throw Error("A withdrawn pledge gets no payment reminder.");
  const invoice = currentOriginal(rows, chosen.ID);
  if (!invoice) throw Error("Issue the invoice before its payment reminder.");
  const paid = rows
    .filter((r) => r.Kind === "payment" && r.Data.Reference === chosen.ID)
    .reduce((n, r) => n + (r.Data.Amount || 0), 0);
  const amount = v.Amount ?? 0;
  if (paid >= amount) throw Error("This invoice is paid in full.");
  // The reminder names the invoice in force, so it asks for what that invoice
  // asked for: a claim changed since needs a corrected invoice first, and the
  // open amount and the list of open invoices then agree with the letter.
  if (invoicedCents(invoice) === null)
    throw Error("The invoice names no amount. Correct the invoice before its payment reminder.");
  if (!invoiceAgrees(invoice, amount))
    throw Error("The claim differs from its invoice. Correct the invoice before its payment reminder.");
  const org = rows.find((r) => r.Kind === "organization")?.Data;
  const recipient = rows.find((r) => r.Kind === "contact" && r.ID === v.Contact)?.Data;
  if (opts.number) requireAddresses(org, recipient);
  const due = laterDay(day, reminderDays);
  const result = {
    index: 13,
    profile: profileID(13),
    title: letterTitles[13],
    width: 210,
    height: 297,
    organization: org?.Label || tr("Fire brigade"),
    event: s.event.Name,
    subject: chosen.ID,
    date: day,
    number: opts.number || null,
    status: tr(opts.number ? "Original" : "Working copy"),
    font: "carlito",
    margin: 25,
    lines: [],
    context: { "payment.reference": printedReference(invoice) || invoiceReference(v, invoice.number) },
    invoiceNumber: invoice.number,
    invoiceDate: invoice.date,
    receivedCents: paid,
    openCents: amount - paid,
    due,
    note: "",
    footer: "",
  };
  result.tables = letterTables(13, result, rows, chosen.ID, {
    invoice: { number: invoice.number, date: invoice.date },
    due,
    workspaceName: printedWorkspace(s.event),
    general: s.event.General,
  });
  return result;
}
// A letter keeps its German heading unless its template names another; the
// English profile name the editor once offered as a default is no heading.
function letterHeading(index, label) {
  return label && label !== profiles[index] ? label : letterTitles[index];
}
// Whether a letter template's heading fits beside the widest number the
// device can issue, as its originals will set it.
export async function letterHeadingFits(index, version, widest) {
  const font = letterFace(version.Fields?.font);
  return headingFits(
    letterHeading(index, version.Label),
    numberMark(widest),
    font,
    font === "carlito" ? await letterFonts() : null,
  );
}
export async function render(s) {
  if (s.tables?.request) return requestLetters([s]);
  if (s.tables?.letterhead) {
    // The face is resolved once, so Carlito is loaded whenever it is used.
    const font = letterFace(s.font);
    return renderLetter({ ...s, font }, font === "carlito" ? await letterFonts() : null);
  }
  const fonts = s.font === "carlito" ? await letterFonts() : null;
  if (s.index === 5 && s.guestCopies === 2) return guestSheets(s, fonts);
  if (s.index === 5) return guestPoster(s, fonts);
  if (s.wordLayout) return wordFiles(s.wordLayout, s.context);
  if (s.tables) return renderTables(s);
  const pdf = standardFontText(new jsPDF({
    unit: "mm",
    format: [s.width, s.height],
    orientation: s.width > s.height ? "landscape" : "portrait",
    compress: true,
  }));
  // The title shows in a viewer's window and in the file's properties.
  pdf.setProperties({ title: s.title || "" });
  if (fonts) addCarlito(pdf, fonts);
  const family = fonts ? "Carlito" : s.font === "carlito" ? "helvetica" : s.font;
  const wordFont = { carlito: "Calibri", helvetica: "Arial", times: "Times New Roman", courier: "Courier New" }[s.font];
  const header = [
    s.organization,
    s.title,
    s.event + " · " + documentDate(s.date, s.language),
    s.status + (s.number ? " " + s.number : ""),
  ];
  const doc = [];
  let y = 14;
  function line(text, size = 10, bold = false) {
    pdf.setFont(family, bold ? "bold" : "normal");
    pdf.setFontSize(size);
    for (const l of pdf.splitTextToSize(text, s.width - 2 * s.margin)) {
      if (y > s.height - 13) {
        pdf.addPage();
        y = 14;
      }
      pdf.text(l, s.margin, y);
      y += size * 0.48 + 1;
    }
    doc.push(
      new Paragraph({
        children: [
          new TextRun({
            text,
            bold,
            font: wordFont,
            size: size * 2,
          }),
        ],
        spacing: { after: 70 },
      }),
    );
  }
  const card = s.index === 3 || s.index === 4;
  if (!card) {
    header.forEach((t, i) => line(t, i === 1 ? 16 : 10, i === 1));
    if (s.note) line(s.note);
    y += 3;
  }
  const per = s.index === 3 ? 3 : s.index === 4 ? 7 : 0;
  if (!per) {
    for (const text of s.lines) line(text, 10, false);
  }
  const mm = (v) => Math.round((v * 1440) / 25.4);
  if (per) {
    const cap = per === 3 ? 12 : 4,
      top = per === 3 ? 15 : 12.5,
      gap = per === 3 ? 14 : 5.5,
      h = per === 3 ? 74 : 33,
      w = per === 3 ? 125 : 130;
    for (let offset = 0; offset < s.lines.length; offset += cap) {
      if (offset) {
        pdf.addPage();
        doc.push(new Paragraph({ pageBreakBefore: true }));
      }
      const content = s.priceCards
        ? s.priceCards.slice(offset, offset + cap)
        : s.lines.slice(offset, offset + cap).map((line) => {
            const split = line.lastIndexOf("   ");
            return split < 0 ? [line, ""] : [line.slice(0, split), line.slice(split + 3)];
          });
      // A card lists its items in large type, without empty rows: the rows
      // share the card's height up to a comfortable line, and the type grows
      // with them. Long names fall back to the measured sizes of the originals,
      // drinks in 11 pt and food in 13 pt.
      const rh = Math.min(h / (content.length + 1), per === 3 ? 13 : 8.5);
      const first = s.firstColumn || 60;
      const fits = (pt) =>
        [[s.cardHeader || s.event, w], ...content.flatMap(([text, price]) => [[text, first], [price, w - first]])].every(([text, room]) => {
          pdf.setFont(family, "bold");
          pdf.setFontSize(pt);
          return pdf.getTextWidth(text || "") <= room - 3;
        });
      let size = Math.min(26, Math.floor(rh * 1.9));
      const least = per === 3 ? 11 : 13;
      while (size > least && !fits(size)) size--;
      size = Math.max(size, least);
      for (let slot = 0; slot < Math.min(per, s.copies || per); slot++) {
        let cy = top + slot * (h + gap);
        const lines = [
          [s.cardHeader || s.event, ""],
          ...content.map(([text, price]) => [text, price]),
        ];
        const wordRows = [];
        for (const [row, cells] of lines.entries()) {
          let x = 25;
          const bold = row === 0;
          pdf.setFont(family, bold ? "bold" : "normal");
          pdf.setFontSize(size);
          // The header spans the card; an item and its price share a row.
          const widths = bold ? [w] : [first, w - first];
          const wordCells = [];
          for (let j = 0; j < widths.length; j++) {
            const text = cells[j] || "";
            if (pdf.getTextWidth(text) > widths[j] - 3)
              throw Error(
                "Card text exceeds the column width: " + text,
              );
            pdf.rect(x, cy, widths[j], rh);
            const price = !bold && j === 1;
            pdf.text(
              text,
              price ? x + widths[j] - 1.9 : x + 1.9,
              cy + rh * 0.69,
              { align: price ? "right" : "left" },
            );
            x += widths[j];
            wordCells.push(
              new TableCell({
                width: { size: mm(widths[j]), type: WidthType.DXA },
                columnSpan: bold ? 2 : undefined,
                children: [
                  new Paragraph({
                    alignment: price ? AlignmentType.RIGHT : AlignmentType.LEFT,
                    spacing: { before: 0, after: 0 },
                    children: [new TextRun({ text, size: size * 2, bold, font: wordFont })],
                  }),
                ],
              }),
            );
          }
          wordRows.push(
            new TableRow({
              height: { value: mm(rh), rule: HeightRule.EXACT },
              children: wordCells,
            }),
          );
          cy += rh;
        }
        doc.push(
          new Table({
            width: { size: mm(w), type: WidthType.DXA },
            rows: wordRows,
          }),
        );
        if (slot < Math.min(per, s.copies || per) - 1)
          doc.push(
            new Paragraph({
              // A card shorter than its slot keeps the slot's place, as in the PDF.
              spacing: { line: mm(gap + h - lines.length * rh), lineRule: "exact" },
              text: "",
            }),
          );
      }
    }
  }
  if (s.footer && !per) line(s.footer, 9);
  const horizontal = s.width > s.height;
  const word = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: mm(Math.min(s.width, s.height)),
              height: mm(Math.max(s.width, s.height)),
              orientation: horizontal
                ? PageOrientation.LANDSCAPE
                : PageOrientation.PORTRAIT,
            },
            margin: {
              left: mm(per ? 25 : s.margin),
              right: mm(per ? 15 : s.margin),
              top: mm(per === 3 ? 15 : 12),
              bottom: mm(per ? 7 : 12),
            },
          },
        },
        children: doc,
      },
    ],
  });
  return {
    pdf: s.lfk
      ? await fillBackground(s.lfk.file, s.lfk.values)
      : pdf.output("blob"),
    docx: await Packer.toBlob(word),
  };
}
