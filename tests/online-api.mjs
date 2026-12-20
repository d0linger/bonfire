import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { admin, basic, createUser } from "./local-api.mjs";

const base = process.env.BONFIRE_URL;
if (
  !base ||
  !["127.0.0.1", "localhost"].includes(new URL(base).hostname) ||
  new URL(base).port === "8137"
)
  throw Error("BONFIRE_URL der separaten Online-Prüfinstallation setzen.");

async function session(authorization) {
  const res = await fetch(base + "/api/login", {
    method: "POST",
    headers: { Authorization: authorization },
  });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie()[0].split(";")[0];
}
async function call(path, cookie, body, status = 200, headers = {}) {
  const res = await fetch(base + "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const value = await res.text();
  assert.equal(res.status, status, value.slice(0, 150));
  return status === 200 ? JSON.parse(value) : null;
}
const cash = await session(admin);
assert.deepEqual(await call("mode", cash), { offline: false });
for (const path of ["prepare", "sync", "renew"]) {
  const response = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: { Cookie: cash },
    body: "{}",
  });
  assert.ok([404, 405].includes(response.status));
}
const suffix = randomUUID().slice(0, 8);
const date = "2141-05-01";
const year = await call("years", cash, {
  Name: "Onlineprüfung " + suffix,
  Starts: date,
  Ends: date,
});
const event = await call("events", cash, {
  Year: year.ID,
  Name: "Übungsfest",
  Starts: date,
  Ends: date,
});
const path = "online?event=" + event.ID;
const send = (body, status = 200) => call(path, cash, body, status);
const snapshot = await send({});
assert.equal(snapshot.role, "Admin");
assert.equal(snapshot.event.Year, year.ID);
assert.equal(snapshot.pending, 0);
assert.equal(snapshot.nextNumber, snapshot.first);
assert.equal(snapshot.token, undefined);
await call(path, "", {}, 401);
const make = (Kind, Label, Amount) => ({
  ID: randomUUID(),
  Target: randomUUID(),
  Kind,
  Data: { Date: date, Label, Amount },
});
{
  const day = "2393-07-01",
    fy = await call("years", cash, {
      Name: "Kontenprüfung",
      Starts: day,
      Ends: day,
    });
  const fest = await call("events", cash, {
    Year: fy.ID,
    Name: "Übungsfest Kasse",
    Starts: day,
    Ends: day,
    Accounts: true,
  });
  const post = (Ops, status = 200) =>
    call("online?event=" + fest.ID, cash, { Ops }, status);
  const bank = await call("fire-accounts", cash, {
    Action: "create",
    Name: "Übungsbank " + suffix,
  });
  const till = await call("fire-accounts", cash, {
    Action: "create",
    Name: "Übungskassa " + suffix,
  });
  for (const ID of [bank, till])
    await call("fire-accounts", cash, { Action: "link", ID, Event: fest.ID });
  const catalog = await call("fire-accounts", cash);
  const local = (id) =>
    catalog.locals.find((r) => r.Master === id && r.Event === fest.ID).ID;
  const tx = (kind, label, amount, data) => {
    const op = make(kind, label, amount);
    Object.assign(op.Data, data, { Date: day });
    return op;
  };
  await post([
    tx("income", "Einmaliger Festumsatz", 35000, { Account: local(till) }),
    tx("transfer", "Einzahlung", 30000, {
      Account: local(till),
      To: local(bank),
    }),
  ]);
  async function checkDisabledAttribution() {
    const options = { "X-Bonfire-Event": fest.ID };
    await call("manage", cash, { Action: "accounts", Accounts: false }, 200, options);
    const frozen = await call("year-balances?year=" + fy.ID, cash);
    assert.equal(frozen.find((b) => b.ID === bank)?.Soll, 30000);
    assert.equal(frozen.find((b) => b.ID === till)?.Soll, 5000);
    await call("manage", cash, { Action: "accounts", Accounts: true }, 200, options);
  }
  await checkDisabledAttribution();
  for (const [ID, Actual] of [
    [bank, 30000],
    [till, 5000],
  ])
    await call("fire-accounts", cash, {
      Action: "count",
      ID,
      Year: fy.ID,
      Opening: 0,
      Actual,
      Revision: 0,
    });
  await checkDisabledAttribution();
  const balances = await call("year-balances?year=" + fy.ID, cash);
  for (const [id, expected] of [
    [bank, 30000],
    [till, 5000],
  ])
    assert.equal(balances.find((b) => b.ID === id).Soll, expected);
  assert.equal(
    balances.reduce((n, b) => n + b.Transfers, 0),
    0,
  );
  assert.equal(
    balances.reduce((n, b) => n + b.Incoming, 0),
    35000,
  );
  const ledger = (await call("events?year=" + fy.ID, cash)).find(
    (e) => e.General,
  );
  await call("manage", cash, { Action: "accounts", Accounts: true }, 200, {
    "X-Bonfire-Event": ledger.ID,
  });
  await call("fire-accounts", cash, {
    Action: "link",
    ID: till,
    Event: ledger.ID,
  });
  const ledgerLocal = (await call("fire-accounts", cash)).locals.find(
    (r) => r.Master === till && r.Event === ledger.ID,
  ).ID;
  await call("online?event=" + ledger.ID, cash, {
    Ops: [
      tx("expense", "Material Vereinsheim", 1000, {
        Account: ledgerLocal,
        Fields: { issuer: "Übungsmarkt" },
      }),
    ],
  });
  const joined = (await call("year-balances?year=" + fy.ID, cash)).find(
    (b) => b.ID === till,
  );
  assert.equal(joined.Soll, 4000);
  assert.equal(new Set(joined.Lines.map((l) => l.Event)).size, 2);
  const purse = tx("wallet", "Börse Blau", undefined, {}),
    terminal = tx("account", "Übungsterminal", undefined, {});
  const cb = tx("cashback", "Bargeld an Gast", 5000, {
    Wallet: purse.Target,
    Account: purse.Target,
    To: terminal.Target,
    Fields: { provider: "Übungsterminal" },
  });
  const fee = tx("fee", "Abrechnungsgebühr", 100, {
    Account: terminal.Target,
    Fields: { provider: "Übungsterminal" },
  });
  const payout = tx("payout", "Bankgutschrift", 4900, {
    Account: terminal.Target,
    To: local(bank),
    Fields: { provider: "Übungsterminal" },
  });
  await post([purse, terminal, cb, fee, payout]);
  const settled = await call("year-balances?year=" + fy.ID, cash);
  assert.equal(
    settled.reduce((n, b) => n + b.Incoming, 0),
    35000,
  );
  assert.equal(
    settled.reduce((n, b) => n + b.Transfers, 0),
    0,
  );
  assert.equal(settled.find((b) => b.ID === bank).Soll, 34900);
  await call("fire-accounts", cash, {
    Action: "edit",
    ID: bank,
    Revision: 1,
    Name: "Inaktiv " + suffix,
    Active: false,
  });
  await post(
    [tx("income", "Gesperrtes Konto", 100, { Account: local(bank) })],
    409,
  );
  const t = tx("template", "Testschrift", undefined, {
    Reference: "guest_poster_letter_or_a4",
    Fields: { font: "times" },
  });
  t.Target = "template:" + t.Data.Reference;
  await post([t]);
  const lib = await call("template-library", cash);
  const release = lib.find(
    (r) => r.source === fest.Name && r.label === "Testschrift",
  );
  assert.ok(release);
  assert.equal(
    (await call("template-library?id=" + release.id, cash)).Fields.font,
    "times",
  );
  const copy = await call(
    "manage",
    cash,
    {
      Action: "copy",
      Target: "Übungsfest B",
      Start: day,
      End: day,
      Year: fy.ID,
      CopyKinds: ["template"],
    },
    200,
    { "X-Bonfire-Event": fest.ID },
  );
  const cloned = await call("online?event=" + copy, cash, {});
  assert.deepEqual(
    cloned.entries.filter((r) => r.Kind !== "contact").map((r) => r.Kind),
    ["template"],
  );
}
{
  const master = await call("fire-accounts", cash, {
    Action: "create",
    Name: "Übertrag " + suffix,
  });
  async function annualLedger(start) {
    const year = await call("years", cash, {
      Name: "Übernahme " + start.slice(0, 4),
      Starts: start,
      Ends: start,
    });
    const [ledger] = await call("events?year=" + year.ID, cash);
    await call("manage", cash, { Action: "accounts", Accounts: true }, 200, {
      "X-Bonfire-Event": ledger.ID,
    });
    await call("fire-accounts", cash, {
      Action: "link",
      ID: master,
      Event: ledger.ID,
    });
    const account = (await call("fire-accounts", cash)).locals.find(
      (l) => l.Master === master && l.Event === ledger.ID,
    ).ID;
    return { year: year.ID, endpoint: "online?event=" + ledger.ID, account };
  }
  const prev = await annualLedger("2761-12-31"),
    next = await annualLedger("2762-01-01");
  const count = (scope, Action, Opening, Actual, Revision, status = 200) =>
    call(
      "fire-accounts",
      cash,
      { ID: master, Year: scope.year, Action, Opening, Actual, Revision },
      status,
    );
  await count(next, "carry", null, null, 0, 422);
  const op = (k, n) => {
    const o = make(k, k, n);
    Object.assign(o.Data, { Date: "2761-12-31", Account: prev.account });
    return o;
  };
  await call(prev.endpoint, cash, {
    Ops: [op("opening", 14500), op("income", 300), op("actual", 14800)],
  });
  // A balance not yet recorded is named as missing, not as a difference.
  const refusal = async (body) => {
    const res = await fetch(base + "/api/" + prev.endpoint, {
      method: "POST", headers: { Cookie: cash, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(res.status, 422);
    return res.text();
  };
  assert.match(await refusal({ Action: "Geschäftsjahr abschließen" }), /The observed balance is still missing: /);
  await count(prev, "count", 14500, 14799, 0);
  assert.match(await refusal({ Action: "Geschäftsjahr abschließen" }), /Check the annual account reconciliation: /);
  await count(prev, "count", 14500, 14800, 1);
  // A closing note goes with a closing only and stays short.
  assert.match(await refusal({ ClosingNote: "Synthetic note" }), /A closing note goes with a closing/);
  assert.match(await refusal({ Action: "Geschäftsjahr abschließen", ClosingNote: "x".repeat(501) }), /up to 500 characters/);
  const closedYear = await call(prev.endpoint, cash, { Action: "Geschäftsjahr abschließen", ClosingNote: "Synthetic year note" });
  assert.equal(closedYear.closingNote, "Synthetic year note");
  // A closed cashbook keeps the note it was closed with; a later one is refused, not dropped.
  assert.match(await refusal({ Action: "Geschäftsjahr abschließen", ClosingNote: "Late synthetic note" }), /already closed; its closing note stays as recorded/);
  await count(next, "carry", null, 14800, 0);
  const [b] = await call("year-balances?year=" + next.year, cash);
  assert.equal(b.Opening, 14800);
  assert.equal(b.Actual, 14800);
  assert.equal(b.PriorActual, 14800);
  // One step creates an account, keeps it in the general cashbook of a fiscal
  // year and records its opening balance there; a closed year takes none.
  const oneStep = await call("fire-accounts", cash, { Action: "create-in-year", Name: "Synthetic cash box " + master.slice(0, 8), Year: next.year, Opening: 2500 });
  const placed = (await call("fire-accounts", cash)).locals.filter((l) => l.Master === oneStep);
  assert.equal(placed.length, 1);
  assert.equal(placed[0].Event, next.endpoint.split("=")[1]);
  const opened = (await call("year-balances?year=" + next.year, cash)).find((x) => x.ID === oneStep);
  assert.equal(opened.Opening, 2500);
  await call("fire-accounts", cash, { Action: "create-in-year", Name: "Synthetic late box " + master.slice(0, 8), Year: prev.year }, 422);
  assert.equal((await call("fire-accounts", cash)).accounts.filter((x) => x.Name === "Synthetic late box " + master.slice(0, 8)).length, 0);
}
const first = make("income", "Barzahlung", 100),
  other = make("income", "Zweite Zahlung", 100);
// This synthetic UUID prefix resembles an IBAN fragment to the free-text redactor.
first.ID = "ab123456" + first.ID.slice(8);
{
  const date = "2461-06-23";
  const poolYear = await call("years", cash, {
    Name: "Zählprüfung",
    Starts: date,
    Ends: date,
  });
  const pool = await call("events", cash, {
    Year: poolYear.ID,
    Name: "Fiktive Sammelzählung",
    Starts: date,
    Ends: date,
  });
  const endpoint = "online?event=" + pool.ID;
  const post = (Ops, status = 200) =>
    call(
      endpoint,
      cash,
      { Ops: Ops.map((op) => ({ ...op, Data: { ...op.Data, Date: date } })) },
      status,
    );
  const a = make("wallet", "Tasche A"),
    b = make("wallet", "Tasche B");
  function count(wallet, phase, n) {
    const op = make("count", "Zählung " + phase, n);
    op.Target =
      "count:" +
      createHash("sha256")
        .update(wallet + "|" + phase)
        .digest("hex")
        .slice(0, 32);
    Object.assign(op.Data, {
      Wallet: wallet,
      Phase: phase,
      Fields: { countMode: "amount", countScope: wallet ? "wallet" : "all" },
    });
    return op;
  }
  await post([
    a,
    b,
    count(a.Target, "Anfang", 10000),
    count(b.Target, "Anfang", 5000),
  ]);
  await post([count("", "Anfang", 15000)], 409);
  const end = count("", "Ende", 38000);
  const topup = make("supply", "Wechselgeld aus Hauptkassa", 3000);
  Object.assign(topup.Data, {
    Wallet: a.Target,
    Account: "Hauptkassa",
    To: a.Target,
  });
  const internal = make("supply", "Wechselgeld aus Nachbartasche", 1000);
  Object.assign(internal.Data, {
    Wallet: b.Target,
    Account: a.Target,
    To: b.Target,
  });
  const donation = make("donation", "Barspende im Gesamtbestand", 2000);
  donation.Data.Method = "Bar";
  const lateTopUp = make("supply", "Change delivered after closing count", 700);
  Object.assign(lateTopUp.Data, { Wallet: a.Target, Account: "Hauptkassa", To: a.Target });
  const receipt = await post([topup, internal, donation, end, lateTopUp]);
  const order = (op) => BigInt(receipt.entries.find((entry) => entry.ID === op.Target).Data.PostingOrder);
  assert.ok(order(topup) < order(end) && order(end) < order(lateTopUp));

  await post([count(b.Target, "Ende", 10000)], 409);
  const settlement = make("income", "Gemeinsame Barabrechnung", 18000);
  settlement.Target = "settlement-total";
  Object.assign(settlement.Data, {
    Method: "Bar",
    Reference: "wallet-settlement-total",
  });
  await post(
    [
      {
        ...settlement,
        ID: randomUUID(),
        Data: { ...settlement.Data, Amount: 20000 },
      },
    ],
    409,
  );
  await Promise.all([post([settlement]), post([settlement])]);
  const booked = (await call(endpoint, cash, {})).entries.filter(
    (r) => r.Kind === "income",
  );
  assert.equal(booked.length, 1);
  assert.equal(booked[0].Data.Amount, 18000);
  await post([
    make("opening", "Anfang", 15000),
    make("actual", "Ist inklusive externer Hauptkassa", 35000),
  ]);
  assert.equal(
    (await call(endpoint, cash, { Action: "Abschluss" })).closed,
    true,
  );
}
await Promise.all([
  ...Array.from({ length: 5 }, () => send({ Ops: [first] })),
  send({ Ops: [other] }),
]);
let current = await send({});
assert.equal(current.last, 2);
assert.equal(current.entries.filter((x) => x.Kind === "income").length, 2);
await send({ Ops: [{ ...first, Data: { ...first.Data, Amount: 333 } }] }, 422);
await send(
  {
    Ops: [
      make("income", "Aus Vorjahr", 20),
      { ...make("income", "Streit", 10), Target: first.Target },
    ],
  },
  409,
);
assert.equal((await send({})).last, 2);

const bill = make("sponsorship", "Fiktive Rechnung", 300);
const invoiceContact = make("contact", "Invoice recipient " + suffix);
invoiceContact.Data.Address = "Fixture Street 1\n1000 Exampletown";
const invoiceOrg = make("organization", "Sample brigade");
invoiceOrg.Target = "organization";
Object.assign(invoiceOrg.Data, { Address: "Fixture Street 2\n1000 Exampletown", Fields: { IBAN: "AT000000000000000000", holder: "Sample brigade", legal: "Test statement" } });
Object.assign(bill.Data, { Contact: invoiceContact.Target, Fields: { service: "Synthetic service", due: date } });
await send({ Ops: [invoiceContact, invoiceOrg, bill] });
const original = make("original", "Originalrechnung");
original.Target = "original:" + bill.Target;
Object.assign(original.Data, {
  Date: date,
  Reference: bill.Target,
  Number: snapshot.first,
  Note: JSON.stringify({
    profile: "invoice_transfer_a4",
    subject: bill.Target,
    number: snapshot.first,
    // No chosen day: the server dates the invoice like its claim, at the latest today.
  }),
});
// A document cannot be dated ahead of today; the refusal keeps its number.
const ahead = structuredClone(original);
ahead.Data.Note = JSON.stringify({ ...JSON.parse(original.Data.Note), date });
await send({ Ops: [ahead] }, 422);
assert.equal((await send({})).nextNumber, snapshot.first);
const firstIssued = (await send({ Ops: [original] })).entries.find((entry) => entry.ID === original.Target);
current = await send({ Ops: [original] });
assert.equal(current.nextNumber, snapshot.first + 1);
assert.equal(
  current.entries.find((entry) => entry.ID === original.Target).Data.PDF,
  firstIssued.Data.PDF,
);
assert.ok(firstIssued.Data.PDF.startsWith("JVBER"));
assert.ok(firstIssued.Data.DOCX.startsWith("UEsD"));
const word = unzipSync(Buffer.from(firstIssued.Data.DOCX, "base64"));
const documentText = strFromU8(word["word/document.xml"]);
assert.ok(documentText.includes(invoiceContact.Data.Label));
assert.match(documentText, /3[.,]00/);
assert.equal(JSON.parse(firstIssued.Data.Note).archive.sourceRevision, 1);
const audit = await call("manage", cash, { Action: "audit" }, 200, {
  "X-Bonfire-Event": event.ID,
});
assert.ok(
  audit.some((row) => row.subject === first.ID && row.username === "leitung"),
);
const reviewer = "online-" + suffix,
  password = randomUUID();
await createUser(admin, {
  Name: reviewer,
  Password: password,
  Role: "Read",
  Event: event.ID,
});
const review = await session(basic(reviewer, password));
await call(path, review, { Ops: [make("income", "Gesperrt", 1)] }, 403);
const [ledger] = (await call("events?year=" + year.ID, cash)).filter(
  (e) => e.General,
);
await call("online?event=" + ledger.ID, review, {}, 403);
assert.equal((await call(path, review, {})).role, "Read");
const writer = "buchung-" + suffix;
await createUser(admin, {
  Name: writer,
  Password: password,
  Role: "Write",
  Event: event.ID,
});
const writeSession = await session(basic(writer, password));
// Write manages the fire brigade accounts; a read account neither lists nor creates one.
const writerAccount = await call("fire-accounts", writeSession, { Action: "create", Name: "Schreibkonto " + suffix });
const listed = (await call("fire-accounts", writeSession)).accounts.find((row) => row.ID === writerAccount);
assert.equal(listed?.Active, true);
await call("fire-accounts", writeSession, { Action: "edit", ID: writerAccount, Name: listed.Name, Active: false, Revision: listed.Revision });
assert.equal((await call("fire-accounts", writeSession)).accounts.find((row) => row.ID === writerAccount).Active, false);
await call("fire-accounts", review, undefined, 403);
await call("fire-accounts", review, { Action: "create", Name: "Lesekonto " + suffix }, 403);
const sponsor = make("contact", "Jahressponsor " + suffix);
sponsor.Data.Address = "Übungsstraße 1";
await call("online?event=" + ledger.ID, cash, { Ops: [sponsor] });
// Write keeps the books of every workspace: it opens the general cashbook
// without a grant and edits a contact recorded there, as an administrator does.
assert.equal((await call("online?event=" + ledger.ID, writeSession, {})).role, "Write");
assert.equal((await call(path, writeSession, {})).entries.some((row) => row.ID === sponsor.Target), true);
// A conflict also answers 200, so the stored contact shows whose change stands.
const sponsorNote = async () =>
  (await call(path, writeSession, {})).entries.find((row) => row.ID === sponsor.Target).Data.Note;
await call(path, writeSession, {
  Ops: [{ ...sponsor, ID: randomUUID(), Base: 1, Data: { ...sponsor.Data, Note: "Edited from the event" } }],
});
assert.equal(await sponsorNote(), "Edited from the event");
await call(path, review, {
  Ops: [{ ...sponsor, ID: randomUUID(), Base: 2, Data: { ...sponsor.Data, Note: "Read-only change" } }],
}, 403);
assert.equal(await sponsorNote(), "Edited from the event");
const payment = make("income", "Vereinsabend", 15);
const posted = await call(path, writeSession, { Ops: [payment] });
assert.equal(posted.role, "Write");
assert.ok(posted.entries.some((row) => row.ID === payment.Target));
const transfer = make("transfer", "Wechselgeld intern", 75);
Object.assign(transfer.Data, { Account: "Tresor", To: "Festkassa" });
// A transfer without one side is refused with the side that is missing.
for (const [side, message] of [["To", "Select the destination account."], ["Account", "Select the source account."]]) {
  const res = await fetch(base + "/api/" + path, {
    method: "POST", headers: { Cookie: writeSession, "Content-Type": "application/json" },
    body: JSON.stringify({ Ops: [{ ...transfer, ID: randomUUID(), Target: randomUUID(), Data: { ...transfer.Data, [side]: "" } }] }),
  });
  const text = await res.text();
  assert.ok(text.includes(message), side + ": " + res.status + " " + text.slice(0, 160));
}
const outlay = make("outlay", "Privater Einkauf", 50);
const observedBalance = make("actual", "Istbestand", 410);
// Write enters the opening balance, which was an administrator's step before.
await call(path, writeSession, { Ops: [make("opening", "Anfang", 0)] });
await send({
  Ops: [
    transfer,
    outlay,
    make("expense", "Material", 40),
    make("refund", "Rückzahlung", 15),
    observedBalance,
  ],
});
const [beforeReimbursement] = await call(
  "events?overview=1&year=" + year.ID,
  review,
);
assert.equal(beforeReimbursement.PaidCents, 40);
assert.equal(beforeReimbursement.OutstandingCents, 50);
const reimbursement = make("reimbursement", "Einkauf erstattet", 50);
reimbursement.Data.Reference = outlay.Target;
await send({ Action: "Abschluss" }, 422);
await send({ Ops: [reimbursement] });
await send({ Action: "Abschluss" }, 422);
const sponsorPayment = make("payment", "Rechnung beglichen", 300);
sponsorPayment.Data.Reference = bill.Target;
await send({ Ops: [sponsorPayment] });
await send({ Action: "Abschluss" }, 422);
await send({ Ops: [{ ...observedBalance, ID: randomUUID(), Base: 1, Data: { ...observedBalance.Data, Note: "Count verified after sponsor payment" } }] });
const ledgerPath = "online?event=" + ledger.ID;
const finalizeYear = { Action: "Geschäftsjahr abschließen" };
await call(ledgerPath, cash, finalizeYear, 409);
await call(path, review, { Action: "Abschluss" }, 403);
for (const scoped of [review, writeSession])
  await call("admin/users", scoped, undefined, 403);
assert.equal((await send({ Action: "Abschluss" })).closed, true);
const originalDetails = {
  Name: event.Name,
  Starts: event.Starts,
  Ends: event.Ends,
};
await call(
  "events/edit",
  cash,
  {
    Event: event.ID,
    Previous: originalDetails,
    Updated: { ...originalDetails, Name: "Nach Abschluss" },
  },
  409,
);
const scopedEvents = await call("events?overview=1&year=" + year.ID, review);
assert.deepEqual(
  scopedEvents.map((e) => e.ID),
  [event.ID],
);
assert.equal(scopedEvents[0].ReceiptsCents, 500);
assert.equal(scopedEvents[0].PaidCents, 90);
assert.equal(scopedEvents[0].OutstandingCents, 0);
assert.equal(scopedEvents[0].Closed, true);
await send({ Ops: [make("income", "Verspätet", 10)] }, 403);
await call(ledgerPath, cash, finalizeYear, 422);
await call(ledgerPath, cash, {
  Ops: [make("opening", "Eröffnung", 0), make("actual", "Gezählt", 0)],
});
// Write closes and reopens the fiscal year from the general cashbook it has no grant for.
assert.equal((await call(ledgerPath, writeSession, finalizeYear)).yearClosed, true);
await call(
  "years/edit",
  cash,
  {
    Year: year.ID,
    Previous: { Name: year.Name, Starts: date, Ends: date },
    Updated: { Name: "Geschlossenes Jahr ändern", Starts: date, Ends: date },
  },
  409,
);
const manage = (id, user, Action, Reason, status) =>
  call("manage", user, { Action, Reason }, status, { "X-Bonfire-Event": id });
await manage(event.ID, cash, "reopen", "Korrektur erforderlich", 409);
// Only an administrator adds an event to the closed fiscal year, closed from
// the start, so cashbook bookings can be assigned to it; and only an
// administrator removes it again.
const lateEvent = { Year: year.ID, Name: "Spätes Fest", Starts: date, Ends: date };
await call("events", writeSession, lateEvent, 403);
const late = await call("events", cash, lateEvent);
assert.equal(late.Closed, true);
await call("online?event=" + late.ID, cash, { Ops: [make("income", "Spät gebucht", 10)] }, 403);
await call("events/delete", writeSession, { Event: late.ID }, 403);
await call("events/delete", cash, { Event: late.ID });
await call(
  ledgerPath,
  cash,
  { Ops: [make("income", "Alter Browserdialog", 10)] },
  403,
);
await manage(event.ID, writeSession, "reopen", "Korrektur erforderlich", 409);
await manage(ledger.ID, writeSession, "year-reopen", "", 422);
await manage(ledger.ID, writeSession, "year-reopen", "Beleg aus Jahresprüfung", 200);
assert.equal((await send({})).closed, true);
assert.equal((await call(ledgerPath, cash, {})).closed, false);
await manage(event.ID, cash, "reopen", "Beleg aus Festabrechnung", 200);
assert.equal((await send({})).closed, false);
await call(path, writeSession, { Ops: [make("income", "Nach Freigabe", 10)] });
// Two independent signed-in cashiers observe the same version before either submits.
async function raceEntries(left, right) {
  const attempts = await Promise.all([cash, writeSession].map(async (cookie, i) => {
    const op = [left, right][i];
    const response = await fetch(base + "/api/" + path, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ Ops: [op] }),
    });
    return response.status;
  }));
  assert.deepEqual([...attempts].sort(), [200, 409]);
  return attempts[0] === 200 ? left : right;
}
const sharedContact = make("contact", "Concurrent contact " + suffix);
await send({ Ops: [sharedContact] });
const edits = ["North entrance", "South entrance"].map((Address) => ({
  ...sharedContact, ID: randomUUID(), Base: 1,
  Data: { ...sharedContact.Data, Address, Note: "Address correction" },
}));
const acceptedContact = await raceEntries(...edits);
const savedContact = (await send({})).entries.find((r) => r.ID === sharedContact.Target);
assert.equal(savedContact.Revision, 2);
assert.equal(savedContact.Data.Address, acceptedContact.Data.Address);

const wallet = make("wallet", "Second shift");
await send({ Ops: [wallet] });
const openingCount = (amount) => {
  const op = make("count", "Opening count", amount);
  op.Target = "count:" + createHash("sha256").update(wallet.Target + "|Anfang").digest("hex").slice(0, 32);
  Object.assign(op.Data, { Wallet: wallet.Target, Phase: "Anfang", Fields: { countMode: "amount", countScope: "wallet" } });
  return op;
};
const acceptedCount = await raceEntries(openingCount(4800), openingCount(5100));
const counts = (await send({})).entries.filter((r) => r.ID === acceptedCount.Target);
assert.equal(counts.length, 1);
assert.equal(counts[0].Data.Amount, acceptedCount.Data.Amount);

const independent = [make("income", "Cashier A", 320), make("income", "Cashier B", 320)];
await Promise.all(independent.map((op, i) => call(path, [cash, writeSession][i], { Ops: [op] })));
const postedIDs = (await send({})).entries.map((row) => row.ID);
for (const op of independent) assert.equal(postedIDs.filter((id) => id === op.Target).length, 1);
const newBill = make("sponsorship", "Shared invoice request", 730);
Object.assign(newBill.Data, { Contact: invoiceContact.Target, Fields: { service: "Synthetic service", due: date } });
await send({ Ops: [newBill] });
const issuers = await Promise.all([cash, writeSession].map((cookie) => call(path, cookie, {})));
const originals = issuers.map(({ nextNumber }) => ({
  ...original, ID: randomUUID(), Target: "original:" + newBill.Target,
  Data: { ...original.Data, Number: nextNumber, Reference: newBill.Target,
    Note: JSON.stringify({ profile: "invoice_transfer_a4", subject: newBill.Target, number: nextNumber }) },
}));
assert.notEqual(issuers[0].nextNumber, issuers[1].nextNumber);
// Both accounts keep the books, so either may issue the original; exactly one does,
// from its own numbers, and the other keeps its next number.
const attempts = await Promise.all([cash, writeSession].map((cookie, i) => fetch(base + "/api/" + path, {
  method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
  body: JSON.stringify({ Ops: [originals[i]] }),
}).then((response) => response.status)));
const winner = attempts.indexOf(200);
assert.ok(winner >= 0 && attempts.filter((status) => status === 200).length === 1, String(attempts));
assert.ok([409, 422].includes(attempts[1 - winner]), String(attempts));
const issuedRows = (await send({})).entries.filter((r) => r.ID === originals[0].Target);
assert.equal(issuedRows.length, 1);
assert.equal(issuedRows[0].Data.Number, issuers[winner].nextNumber);
assert.ok(issuedRows[0].Data.PDF.startsWith("JVBER"));
assert.ok(issuedRows[0].Data.DOCX.startsWith("UEsD"));
assert.notEqual(issuedRows[0].Data.PDF, firstIssued.Data.PDF);
assert.equal((await call(path, [cash, writeSession][1 - winner], {})).nextNumber, issuers[1 - winner].nextNumber);
const beforeReceipt = (await send({})).last;
const receiptPost = make("income", "Acknowledged booking", 100);
assert.deepEqual(await send({ Ops: [receiptPost], ReceiptOnly: true }), { saved: true });
assert.deepEqual(await send({ Ops: [receiptPost], ReceiptOnly: true }), { saved: true });
await Promise.all([send({}), send({ Ops: [make("income", "Next booking", 100)], ReceiptOnly: true })]);
assert.equal((await send({})).last, beforeReceipt + 2);
await call("logout", cash, {});
await send({}, 401);
console.log("PASS concurrent online bookings, contact revisions, wallet counts, issuance, access control and closing");
