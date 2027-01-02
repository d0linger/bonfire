import { jsPDF } from "jspdf";
import { standardFontText } from "./pdf-text.js";
import { journalNumbers } from "./exchange.js";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  PageOrientation,
  AlignmentType,
  Footer,
  Header,
  PageNumber,
} from "docx";
import { priceCategoryLabel, financialLabel, eur, types, eventStatementSummary, denom, openBills, signedEur, standingBalances, summary } from "./domain.js";
import { letterTables } from "./letter.js";
import { closure, zeroStart } from "./context.js";
import { fileAvailable } from "./evidence.js";
import { documentDate, tr } from "./document-text.js";
import { verbatim } from "./i18n.js";
const mm = (v) => Math.round((v * 1440) / 25.4);
// A guest sees the item, its variant and note, and the allergen letters marked
// for the footnote.
const guestItem = (d) =>
  [d.Fields?.guest || d.Label, d.Variant, d.Note].filter(Boolean).join(" · ") +
  (d.Fields?.allergens ? " (*" + d.Fields.allergens + ")" : "");
function questionLines(list) {
  const questions = list.filter((r) => r.Kind === "source-question" && r.Data.Status !== "Resolved");
  return [tr("Open source questions in scope") + ": " + questions.length, ...questions.map((r) => r.Data.Label + " · " + r.Data.Reference)];
}
// The incoming invoices unpaid at the end of the last day, whenever they were
// recorded: the closing report names them, as nothing else in it does.
function unpaidLines(rows, until) {
  const bills = openBills(rows.filter((r) => !until || (r.Data.Date || "") <= until));
  return [
    tr("Incoming invoices to pay") + ": " + bills.length + (bills.length ? " · " + eur(bills.reduce((n, b) => n + b.open, 0)) : ""),
    ...bills.map(({ bill, open }) =>
      [bill.Data.Label, bill.Data.Fields?.due && tr("Due on") + " " + documentDate(bill.Data.Fields.due), eur(open)].filter(Boolean).join(" · ")),
  ];
}
// What the standard letter thanks for. A booking of the cashbook belongs to no
// event unless it names one; an amount the account may not see is left out.
const thanks = (kind, amount, event) =>
  tr(
    amount != null
      ? event ? "Thank you for your support of " + eur(amount) + " at " + verbatim(event) + "." : "Thank you for your support of " + eur(amount) + "."
      : event ? "Thank you for your support at " + verbatim(event) + "." : "Thank you for your support.",
  ) + " " +
  tr(kind === "sponsorship" ? "Your contribution supports the work of our fire brigade." : "Your donation supports the work of our fire brigade.");
export function tablesFor(i, s, rows, subject, opts) {
  const row = rows.find((r) => r.ID === subject),
    v = row?.Data || {};
  const period = rows.find((r) => r.Kind === "period" && r.ID === opts.period);
  const list = rows.filter(
    (r) =>
      (!period ||
        (r.Data.Date >= period.Data.Date && r.Data.Date <= period.Data.To)) &&
      (!opts.bar || r.Data.Bar === opts.bar),
  );
  if (i === 0 || i === 1) return letterTables(i, s, rows, subject, opts);
  if (i === 5) {
    const prices = rows.filter(
      (r) => r.Kind === "price" && r.Data.Status === "Freigegeben",
    );
    const blocks = [...new Set(prices.map((r) => r.Data.Category))].map(
      (category) => ({
        // A category of its own keeps its name; the built-in ones are translated.
        // The poster names the drinks in the plural, as the original does.
        headers: [
          category === "Getränk"
            ? tr("Drinks")
            : priceCategoryLabel(category) === category
              ? category
              : tr(priceCategoryLabel(category)),
          tr("Unit"),
          tr("Price"),
        ],
        widths: [s.width - 105, 37, 38],
        rows: prices
          .filter((r) => r.Data.Category === category)
          .map(({ Data: d }) => [guestItem(d), d.Unit, eur(d.Amount)]),
        // On the poster an item stands on one line with its sizes side by
        // side: the name in bold, its note and allergen letters smaller.
        items: [
          ...prices
            .filter((r) => r.Data.Category === category)
            .reduce((items, { Data: d }) => {
              const item = {
                name: [d.Fields?.guest || d.Label, d.Variant].filter(Boolean).join(" "),
                note: d.Note || "",
                allergens: d.Fields?.allergens || "",
              };
              const key = JSON.stringify(item);
              const known = items.get(key) || { ...item, sizes: [] };
              known.sizes.push([d.Unit || "", eur(d.Amount)]);
              return items.set(key, known);
            }, new Map())
            .values(),
        ],
      }),
    );
    const allergens = prices.some((r) => r.Data.Fields?.allergens);
    const footnote = allergens ? tr("* Allergen information: see the notice") : "";
    return {
      intro: s.event,
      blocks,
      after: [footnote, s.note].filter(Boolean),
      // The allergen letters point to the notice the law asks for; the closing
      // line is the template's text, or what the proceeds are for.
      footnote,
      closing: s.note || tr("The proceeds go to our fire brigade."),
    };
  }
  if (i === 6) {
    const contact = rows.find((r) => r.ID === v.Contact)?.Data;
    return {
      letter: true,
      address: [
        contact?.Label,
        ...(contact?.Address || "").split(/\r?\n/),
      ].filter(Boolean),
      meta: [documentDate(s.date)],
      intro: contact?.Fields?.salutation || tr("Dear supporter,"),
      blocks: [],
      after: [
        s.note || thanks(row?.Kind, v.Amount, opts.general ? String(v.Fields?.event || "").trim() : s.event),
        tr("Yours sincerely"),
        s.organization,
      ],
    };
  }
  if (i === 7) {
    const pooled = v.Fields?.countScope === "all";
    const related = rows.filter((r) =>
      pooled
        ? r.Kind === "count" && r.Data.Fields?.countScope === "all"
        : v.Wallet && r.Data.Wallet === v.Wallet,
    );
    const get = (kind, phase) =>
      related.find((r) => r.Kind === kind && r.Data.Phase === phase)?.Data;
    const plan = related.find((r) => r.Kind === "plan")?.Data,
      begin = get("count", "Anfang"),
      end = get("count", "Ende");
    const qty = (c, obj) => (obj?.Pieces ? String(obj.Pieces[c] ?? 0) : "");
    return {
      intro: row
        ? (pooled ? tr("All wallets") + " · " : "") +
          tr(financialLabel(v.Phase)) +
          " · " +
          tr(financialLabel(v.Status) || "Unconfirmed")
        : tr("Blank cash count"),
      blocks: [
        {
          headers: ["Denomination", "Planned", "Opening", "Closing", "Closing value", "Note"].map(tr),
          widths: [30, 25, 30, 25, 30, 40],
          rows: denom.map((c) => [
            eur(c),
            qty(c, plan),
            qty(c, begin),
            qty(c, end),
            end?.Pieces ? eur((end.Pieces[c] || 0) * c) : "",
            "",
          ]),
        },
      ],
      after: [
        row
          ? tr("Counted total") + ": " + eur(v.Amount)
          : tr("Wallet") + ": ____________________",
        tr("Counted by") + ": ____________________     " + tr("Checked by") + ": ____________________",
        v.Status === "Bestätigt"
          ? tr("Confirmed") + ": " +
            v.Fields?.confirmedBy +
            " · " +
            documentDate(v.Fields?.confirmedAt)
          : "",
      ].filter(Boolean),
    };
  }
  if (i === 8) {
    const bar = rows.find((r) => r.ID === opts.bar);
    const groups = bar ? [bar] : rows.filter((r) => r.Kind === "bar");
    const detail = groups.map((b) => {
      const x = eventStatementSummary(list.filter((r) => r.Data.Bar === b.ID));
      return [b.Data.Label, eur(x.receipts), eur(x.costs), eur(x.result)];
    });
    const all = eventStatementSummary(list);
    if (!bar) {
      const sheet = list.filter((r) => r.Kind === "sheet");
      if (!sheet.length) {
        const common = eventStatementSummary(list.filter((r) => !r.Data.Bar && r.Kind !== "assigned"));
        // Bookings of no bar: costs and receipts both, such as a shared purchase or a donation.
        detail.push([
          tr("Not assigned to a bar"),
          eur(common.receipts),
          eur(common.costs),
          eur(common.result),
        ]);
      }
      const assigned = list.filter((r) => r.Kind === "assigned");
      if (assigned.length) {
        const x = eventStatementSummary(assigned);
        detail.push([tr("From the cashbook"), eur(x.receipts), eur(x.costs), eur(x.result)]);
      }
      // An event without bookings has the result its settlement sheet states.
      if (sheet.length) {
        const x = eventStatementSummary(sheet);
        detail.push([tr("According to the settlement sheet"), eur(x.receipts), eur(x.costs), eur(x.result)]);
      }
    }
    detail.push([
      tr(bar ? "Direct surplus" : "Whole event"),
      eur(all.receipts),
      eur(all.costs),
      eur(all.result),
    ]);
    return {
      intro: bar ? bar.Data.Label : s.event,
      blocks: [
        {
          headers: ["Area", "Receipts", "Costs", "Result"].map(tr),
          widths: [54, 42, 42, 42],
          rows: detail,
        },
      ],
      after: [
        tr("Result after paid costs") + ": " + eur(all.ear),
        tr("Outstanding reimbursements") + ": " + eur(all.outstanding),
      ],
    };
  }
  if (i === 9) {
    const result = closure(list, !!opts.accounts, opts.closed, rows, period?.Data.To, zeroStart(opts.general !== false, rows, period?.Data.Date, !!opts.accounts))["report.closing"];
    const balances = result.account_lines || [{
      label: tr("Total balance"), theoretical_cents: result.book_balance_cents,
      actual_cents: result.actual_closing_cents, difference_cents: result.difference_cents,
    }];
    // A balance not observed yet is named in the document's language.
    const amount = (cents) => (cents == null ? tr("Pending") : eur(cents));
    const files = list.filter(r => ["attachment", "original"].includes(r.Kind));
    const complete = files.filter(r => fileAvailable(r.Data) && !r.Data.uploadPending);
    return {
      // The period reads as in the journal: its dates joined by a dash.
      intro: [opts.workspaceName || s.event, period?.Data.Label,
        [period?.Data.Date || opts.starts, period?.Data.To || opts.ends].filter(Boolean).map((day) => documentDate(day)).join(" – ")]
        .filter(Boolean).join(" · "),
      blocks: [{
        headers: ["Balance", "Expected", "Actual", "Difference"].map(tr), widths: [60, 38, 38, 38],
        rows: balances.map(b => [b.label, amount(b.theoretical_cents), amount(b.actual_cents), amount(b.difference_cents)]),
      }],
      after: [
        tr(opts.closed ? "Workspace closed" : "Provisional statement"),
        ...(opts.closed && opts.closingNote ? [tr("Closing note") + ": " + opts.closingNote] : []),
        opts.cashAudit ? tr("Cash audit") + ": " + tr(opts.cashAudit) : tr(opts.general ? "Cash audit: not recorded" : "Independent review: not recorded"),
        tr("Registered documents with complete files") + ": " + complete.length + " / " + files.length,
        ...questionLines(list),
        ...unpaidLines(rows, period?.Data.To),
        tr("Unresolved conflicts") + ": " + opts.conflicts,
        tr("Devices awaiting confirmation") + ": " + (opts.pending ?? tr("Unknown")),
      ],
    };
  }
  if (i === 10) {
    const dates = [period?.Data.Date || opts.starts, period?.Data.To || opts.ends]
      .filter(Boolean).map((day) => documentDate(day)).join(" – ");
    // An empty table gives way to a sentence that says it is empty.
    const booked = list
            .filter((r) =>
              [
                "income",
                "expense",
                "refund",
                "deposit",
                "deposit-return",
                "transfer",
                "outlay",
                "reimbursement",
                "payment",
                "donation",
                "card",
                "fee",
                "presale",
                "payout",
              ].includes(r.Kind),
            )
            .sort((a, b) => (a.Data.Date || "").localeCompare(b.Data.Date || ""));
    // The numbers are those of the whole journal, as in the reviewer's sheet.
    const numberOf = new Map(journalNumbers(rows).map(({ row, number }) => [row.ID, number]));
    const money = summary(booked);
    const openings = standingBalances(list, !!opts.accounts).filter((r) => r.Kind === "opening");
    const opening = openings.reduce((n, r) => n + (r.Data.Amount || 0), 0);
    // The end figure is the book balance the closing reconciliation states.
    const end = closure(list, !!opts.accounts, opts.closed, rows, period?.Data.To, zeroStart(opts.general !== false, rows, period?.Data.Date, !!opts.accounts))["report.closing"].book_balance_cents;
    const register = {
      intro: [opts.workspaceName || s.event, period?.Data.Label, dates].filter(Boolean).join(" · "),
      blocks: [
        {
          headers: ["No.", "Date", "Type", "Description", "Payment method", "Amount"].map(tr),
          widths: [14, 28, 42, 108, 40, 35],
          align: ["right", "left", "left", "left", "left", "right"],
          empty: tr("No bookings in this period."),
          rows: booked.map((r) => [
              String(numberOf.get(r.ID) || ""),
              documentDate(r.Data.Date),
              tr(types[r.Kind]),
              // A cashbook booking names the event it is assigned to.
              r.Data.Label + (opts.assignments?.[r.ID]?.Name ? " · " + tr("Event") + ": " + opts.assignments[r.ID].Name : ""),
              tr(r.Data.Method ? financialLabel(r.Data.Method) : "Not specified"),
              signedEur(r),
            ]),
        },
        {
          headers: ["Summary", "Amount"].map(tr),
          widths: [180, 87],
          align: ["left", "right"],
          rows: booked.length
            ? [
                ...(openings.length ? [[tr("Opening balance"), eur(opening)]] : []),
                [tr("Income"), eur(money.receipts)],
                [tr("Expenses"), eur(-money.paid)],
                end != null ? [tr("Book balance at the end"), eur(end)] : [tr("Income less expenses"), eur(money.ear)],
              ]
            : [],
        },
        {
          headers: ["Document", "Allocation", "Availability"].map(tr),
          widths: [110, 90, 73],
          empty: tr("No supporting documents are registered."),
          rows: [...list
            .filter((r) => r.Kind === "attachment")
            .map((r) => [
              r.Data.Filename || r.Data.Label,
              rows.find((x) => x.ID === r.Data.Reference)?.Data.Label ||
                tr("Outstanding"),
              tr(
                r.Data.uploadPending
                  ? "Local file, upload pending"
                  : r.Data.File
                    ? "Available locally"
                    : r.Data.FileAvailable ? "File available" : "Metadata available, file pending",
              ),
            ]),
          // What stands in for a receipt, with its reason.
          ...list.filter((r) => r.Own).map((r) => [tr(r.Own.Proof === "own" ? "Substitute receipt" : "No receipt needed"), r.Data.Label, r.Own.Reason])],
        },
      ],
      after: [],
    };
    register.after = register.blocks.map((block) => (block.rows.length ? "" : block.empty || "")).filter(Boolean);
    // A gap in the numbers is no deleted booking: balances and other entries
    // with an amount are numbered in the reviewer's sheet as well.
    if (booked.length) register.after.unshift(tr("The numbers are those of the reviewer's sheet, which also numbers balances and other entries with an amount."));
    register.blocks = register.blocks.filter((block) => block.rows.length);
    return register;
  }
  return null;
}

export async function renderTables(s) {
  const spec = s.tables;
  const pdf = standardFontText(new jsPDF({
    unit: "mm",
    format: [s.width, s.height],
    orientation: s.width > s.height ? "landscape" : "portrait",
    compress: true,
  }));
  pdf.setProperties({ title: s.title || "" });
  const family = s.font || "helvetica";
  const word = [];
  const point = (size, text, bold = false, align = "left") =>
    new Paragraph({
      spacing: { after: 60 },
      alignment: align === "right" ? AlignmentType.RIGHT : AlignmentType.LEFT,
      children: [
        new TextRun({
          text: String(text),
          size: Math.round(size * 2),
          bold,
          font: {
            helvetica: "Arial",
            times: "Times New Roman",
            courier: "Courier New",
          }[family],
        }),
      ],
    });
  const left =
    s.layoutMargin ??
    (spec.letter ? 25 : s.index === 10 ? 12 : 15);
  const width = s.width - left * 2;
  const top = s.layoutMargin ?? 15,
    bottom = Math.max(17, s.layoutMargin ?? 17);
  let y = top + 3;
  function page() {
    pdf.addPage();
    y = top;
    const size = pdf.getFontSize(),
      face = pdf.getFont();
    pdf.setFont(family, "normal");
    pdf.setFontSize(9);
    const headerLines = pdf.splitTextToSize(
      s.organization + " · " + s.title + " · " + (s.number || s.status),
      width,
    );
    if (headerLines.length > 4)
      throw Error("The header exceeds the space on the following page.");
    pdf.text(headerLines, left, y);
    y += 5 * headerLines.length + 5;
    pdf.setFont(face.fontName, face.fontStyle);
    pdf.setFontSize(size);
  }
  function flow(t, size = 11, bold = false) {
    t = String(t);
    pdf.setFont(family, bold ? "bold" : "normal");
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(t, width);
    for (const line of lines) {
      if (y > s.height - bottom - 1) page();
      pdf.text(line, left, y);
      y += size * 0.46 + 1.4;
    }
    word.push(point(size, t, bold));
  }
  if (spec.letter) {
    y = 66;
    flow(
      [s.organization, spec.senderAddress].filter(Boolean).join(" · "),
      10,
      true,
    );
    if (y > 78) throw Error("The sender address exceeds the address window.");
    const metaX = s.width - left - 60;
    pdf.setFont(family, "normal");
    pdf.setFontSize(12);
    const addressLines = spec.address.flatMap((line) =>
      pdf.splitTextToSize(String(line), metaX - left - 6),
    );
    if (addressLines.length > 6)
      throw Error(
        "The recipient address exceeds the address window. Check its length and line breaks.",
      );
    pdf.text(addressLines, left, 79, { lineHeightFactor: 1.13 });
    for (const line of spec.address) word.push(point(12, line));
    pdf.setFontSize(10);
    const metaLines = spec.meta.flatMap((line) =>
      pdf.splitTextToSize(String(line), 60),
    );
    if (metaLines.length > 7)
      throw Error("The receipt details exceed the address window.");
    pdf.text(metaLines, metaX, 79);
    word.push(point(10, spec.meta.join(" · ")));
    y = Math.max(
      113,
      79 + 5 * Math.max(addressLines.length, metaLines.length) + 6,
    );
    flow(s.title, 16, true);
    y = Math.max(y, 125);
    flow(spec.intro, 13);
    y += 6;
  } else {
    flow(s.organization, 10);
    flow(s.title, 16, true);
    flow(spec.intro, 11);
    flow(documentDate(s.date, s.language) + " · " + s.status, 9);
    y += 4;
  }
  for (const block of spec.blocks) {
    const font = s.index === 10 ? 9 : 10;
    const tables = [];
    const total = block.widths.reduce((a, b) => a + b, 0);
    const widths = block.widths.map((w) => (w * width) / total);
    function grid(cells, header = false, record = true) {
      pdf.setFont(family, header ? "bold" : "normal");
      pdf.setFontSize(font);
      const lines = cells.map((v, i) =>
        pdf.splitTextToSize(String(v), widths[i] - 4),
      );
      const lh = font * 0.38 + 1;
      const height = Math.max(
        s.index === 7 ? 8 : 7,
        Math.max(...lines.map((l) => l.length)) * lh + 3,
      );
      if (height > s.height - 55)
        throw Error("A table row exceeds the page height.");
      if (y + height > s.height - bottom) {
        page();
        if (!header) grid(block.headers, true, false);
      }
      if (y + height > s.height - bottom)
        throw Error(
          "The table row and repeated header exceed the available page height.",
        );
      pdf.setFont(family, header ? "bold" : "normal");
      pdf.setFontSize(font);
      let x = left;
      for (let j = 0; j < cells.length; j++) {
        const width = widths[j];
        pdf.setDrawColor(155);
        pdf.setLineWidth(0.17);
        if (header) pdf.setFillColor(236, 238, 241);
        pdf.rect(x, y, width, height, header ? "FD" : "S");
        // Amounts and numbers stand right-aligned, so their digits line up.
        if (block.align?.[j] === "right") pdf.text(lines[j], x + width - 2, y + lh, { lineHeightFactor: 1.15, align: "right" });
        else pdf.text(lines[j], x + 2, y + lh, { lineHeightFactor: 1.15 });
        x += width;
      }
      if (record)
        tables.push(
          new TableRow({
            tableHeader: header,
            cantSplit: true,
            children: cells.map(
              (v, i) =>
                new TableCell({
                  width: { size: mm(widths[i]), type: WidthType.DXA },
                  children: [point(font, v, header, block.align?.[i])],
                }),
            ),
          }),
        );
      y += height;
    }
    grid(block.headers, true);
    for (const row of block.rows) grid(row);
    word.push(
      new Table({
        width: {
          size: mm(width),
          type: WidthType.DXA,
        },
        rows: tables,
      }),
    );
    y += 6;
    word.push(point(4, ""));
  }
  for (const t of spec.after) flow(t, 10);
  for (let i = 1; i <= pdf.getNumberOfPages(); i++) {
    pdf.setPage(i);
    pdf.setFontSize(8);
    const footerLines = pdf.splitTextToSize(
      (s.footer || s.event) + " · " + i + " / " + pdf.getNumberOfPages(),
      width,
    );
    if (footerLines.length > 2)
      throw Error("The footer exceeds the available space.");
    pdf.text(footerLines, left, s.height - 6 - (footerLines.length - 1) * 3.4);
  }
  const wide = s.width > s.height;
  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: mm(Math.min(s.width, s.height)),
              height: mm(Math.max(s.width, s.height)),
              orientation: wide
                ? PageOrientation.LANDSCAPE
                : PageOrientation.PORTRAIT,
            },
            margin: {
              left: mm(left),
              right: mm(left),
              top: mm(s.layoutMargin ?? 15),
              bottom: mm(s.layoutMargin ?? 15),
            },
          },
        },
        headers: {
          default: new Header({
            children: [point(8, s.cardHeader || s.organization)],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: (s.footer || s.event) + " · ",
                    size: 16,
                  }),
                  new TextRun({
                    children: [
                      PageNumber.CURRENT,
                      " / ",
                      PageNumber.TOTAL_PAGES,
                    ],
                    size: 16,
                  }),
                ],
              }),
            ],
          }),
        },
        children: word,
      },
    ],
  });
  return { pdf: pdf.output("blob"), docx: await Packer.toBlob(doc) };
}
