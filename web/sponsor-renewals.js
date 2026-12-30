// Last year's sponsors, offered where this year's receivables are entered: in
// the general cashbook those of last year's cashbook, under an event's
// payments and costs those of last year's event and the cashbook's for it.
import { amountInput, eur, mergedContact, renewedSponsors, sameWords, typedCents } from "./domain.js";
import { amountBox } from "./amount-field.js";
import { esc, named, own, route } from "./workplace.js";
import { verbatim } from "./i18n.js";

// A contact as the server gives those of other workspaces: one merged into
// another is that one, any other archived one is none.
function contactOf(contacts, id) {
  const kept = mergedContact(contacts, id);
  return contacts.get(kept)?.Retired ? "" : kept || "";
}

// The sponsors listed here, each with the receivable of this year that renewed
// it. That is judged over both whole years, as a sponsor of the cashbook may
// have been asked in an event: a receivable renews one sponsor at most, the
// one it was created from. Those of this workspace are its entries, those of
// the others came with the list.
// In the cashbook one was for the event it names, or else for the one a
// payment of it is assigned to, of several the one with the first ID, as the
// server takes it for the others.
export function renewalList(out, entries, scope, assignments = {}) {
  const contacts = new Map(entries.filter((r) => r.Kind === "contact").map((r) => [r.ID, r.Data]));
  const paidFor = new Map();
  for (const { ID, Kind, Data } of entries) {
    const event = Kind === "payment" && assignments[ID];
    if (event && !(paidFor.get(Data.Reference)?.Event < event.Event)) paidFor.set(Data.Reference, event);
  }
  const here = entries.filter((r) => r.Kind === "sponsorship" && !r.Data.Retired).map(({ ID, Data }) =>
    ({ ID, Data: { ...Data, Renews: Data.Fields?.renews, Contact: contactOf(contacts, Data.Contact), Event: scope.General ? Data.Fields?.event?.trim() || paidFor.get(ID)?.Name : scope.Name } }));
  const renewed = renewedSponsors(out.sponsors, [...here, ...out.others.map((r) => ({ ID: r.ID, Data: r, Space: r }))]);
  return out.sponsors.filter((x) => x.Here).map((sponsor) => ({ sponsor, renewed: renewed.get(sponsor) }));
}

const nameOf = (x) => [x.ContactLabel, x.Label].filter(Boolean).map((t) => verbatim(t)).join(" · ");

// ticked: the sponsors chosen so far. folded: the list was closed by hand.
export function renewalPanel(from, list, ticked, folded) {
  const open = list.filter((x) => !x.renewed);
  // In the cashbook some were for an event; under an event they all were.
  const events = list.some((x) => x.sponsor.Event && sameWords(x.sponsor.Event) !== sameWords(from));
  const row = ({ sponsor: x, renewed }) =>
    '<tr><td class="renewal-tick">' +
    (renewed ? "" : '<label><input type="checkbox" data-renew="' + esc(x.ID) + '"' + (ticked.has(x.ID) ? " checked" : "") + ' aria-label="' + esc(nameOf(x)) + '"></label>') +
    '</td><td class="renewal-name">' + (x.ContactLabel ? own(x.ContactLabel) : "—") +
    '</td><td class="renewal-text">' + own(x.Label) + "</td>" +
    (events ? '<td class="renewal-event">' + own(x.Event) + "</td>" : "") +
    '<td class="num renewal-amount">' + eur(x.Amount) + '</td><td class="renewal-action">' +
    (renewed
      ? '<span class="st">Renewed</span>' + (renewed.Space ? " <small>" + named({ Name: renewed.Space.Space, General: renewed.Space.General }) + "</small>" : "")
      : '<button type="button" class="secondary" data-repeat-booking="renewal:' + esc(x.ID) + '" aria-haspopup="dialog" aria-label="' +
        esc("Create receivable · " + nameOf(x)) + '">Create receivable</button>') +
    "</td></tr>";
  return (
    '<section id="renewals" class="renewals"><h2 tabindex="-1">Last year\'s sponsors</h2><p class="muted">' +
    esc("From " + verbatim(from) + ": " + open.length + " of " + list.length + " not renewed yet.") +
    "</p><details" + (folded || !open.length ? "" : " open") + "><summary>Sponsors</summary>" +
    '<div class="list"><table class="renewal-list"><thead><tr><th scope="col"><span class="visually-hidden">Select</span></th><th scope="col">Sponsor</th><th scope="col">Receivable</th>' +
    (events ? '<th scope="col">Event</th>' : "") +
    '<th scope="col" class="num">Amount</th><th aria-label="Actions"></th></tr></thead><tbody>' + list.map(row).join("") + "</tbody></table></div>" +
    (open.length
      ? '<div class="actions">' +
        (open.length > 1 ? '<button type="button" data-act="renewSelected" aria-haspopup="dialog">Create selected receivables</button><button type="button" class="secondary" data-act="renewAll">Select all</button>' : "") +
        route("Dokumente", "Ask by letter").replace("<button ", '<button data-doc="asking" ') + "</div>"
      : "") +
    "</details></section>"
  );
}

// Several line items, or one for more than a single piece, set their amount:
// it changes with them, in the receivable's own form.
const fixedByLines = (x) => x.Lines?.length > 1 || (x.Lines?.length === 1 && x.Lines[0].QuantityMilli !== 1000);

// The selected sponsors before they are saved: one date, and each amount to change.
export const renewalFields = (chosen, dateField) =>
  dateField +
  '<fieldset class="renewal-amounts"><legend>Amounts</legend>' +
  chosen
    .map((x, i) => {
      const about = 'name="amount-' + i + '" value="' + esc(amountInput(x.Amount)) + '"';
      return "<label><span>" + esc(nameOf(x)) + "</span>" +
        (fixedByLines(x)
          ? "<input " + about + " readonly><small>The amount of its line items. To change it, create this receivable on its own.</small>"
          : amountBox(about + " required")) + "</label>";
    })
    .join("") +
  '</fieldset><p class="renewal-total" role="status"></p>';

const amounts = (form, count) => Array.from({ length: count }, (_, i) => typedCents(form.elements["amount-" + i].value));

export function showRenewalTotal(form, count) {
  let total;
  try {
    total = eur(amounts(form, count).reduce((sum, n) => sum + n, 0));
  } catch {
    total = "—"; // An amount is still being typed.
  }
  form.querySelector(".renewal-total").textContent = "Total " + total;
}

// A new receivable as last year's was, which it names: sponsor, text, amount,
// type and line items. In the cashbook its document names the same event
// again, when this year has one of that name.
export function renewedReceivable(x, scope, events) {
  const event = scope.General && x.Named && events.find((e) => !e.General && sameWords(e.Name) === sameWords(x.Event));
  return {
    Label: x.Label, Amount: x.Amount, Contact: x.Contact,
    ...(x.Lines?.length ? { Lines: x.Lines } : {}),
    Fields: { renews: x.ID, claimType: x.ClaimType || "sponsor", ...(event ? { event: event.Name } : {}) },
  };
}

// The receivables of a form of selected sponsors, as they are saved.
export const renewedReceivables = (form, chosen, scope, events) =>
  amounts(form, chosen.length).map((Amount, i) => {
    const data = renewedReceivable(chosen[i], scope, events);
    return {
      ...data, Amount, Date: form.elements.Date.value, Fields: { ...data.Fields, pledge: "Offen" },
      // Its one line item takes the amount entered.
      ...(data.Lines && !fixedByLines(chosen[i]) ? { Lines: [{ ...data.Lines[0], UnitCents: Amount }] } : {}),
    };
  });
