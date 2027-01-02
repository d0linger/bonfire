// What narrows a booking list: its filters, whom each booking is with, how an
// address carries the filters, and those an account keeps by name.
import { byName, mergedContact, sameWords, types } from "./domain.js";

// Each filter with its caption, in the order of the form and the chips.
export const filterTitles = {
  partner: "Business partner",
  min: "Amount from",
  max: "Amount to",
  from: "From",
  until: "To",
  kind: "Transaction type",
  flow: "Counts as",
  category: "Category",
  method: "Payment method",
  account: "Account",
  bar: "Bar",
  event: "Event",
  document: "Supporting document",
};
export const flowChoices = [["income", "Income"], ["expense", "Expenses"]];
export const documentChoices = [["missing", "Without a document"], ["present", "With a document"], ["stated", "Substitute receipt or none needed"]];
// Text longer than any an entry holds is no filter.
const longest = 500;
// A day of the calendar, as an address can name any.
const day = {
  /** @param {string} value */
  test(value) {
    const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + "T12:00:00Z") : new Date(NaN);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
  },
};
const cents = /^\d{1,12}$/, oneOf = (choices) => new RegExp("^(?:" + choices.map(([value]) => value).join("|") + ")$");
const forms = { from: day, until: day, min: cents, max: cents, flow: oneOf(flowChoices), document: oneOf(documentChoices) };
const fits = (key, value) =>
  typeof value === "string" && !!value && value.length <= longest && (key === "kind" ? Object.hasOwn(types, value) : !forms[key] || forms[key].test(value));
// The filters among values that a form, a button, an address or the browser's
// storage names: the known ones, each with a value it can have.
export const knownFilters = (named) =>
  Object.fromEntries(Object.keys(filterTitles).filter((key) => fits(key, named?.[key])).map((key) => [key, named[key]]));

// The search and filters as one text, "" for none, and read back from it.
export function listQuery({ search, filters }) {
  const query = String(new URLSearchParams({ ...(search ? { search } : {}), ...knownFilters(filters) }));
  return query && "?" + query;
}
export function queriedList(query) {
  const named = Object.fromEntries(new URLSearchParams(query || ""));
  return { search: named.search || "", filters: knownFilters(named) };
}
// The part of it an address may carry: a browser keeps addresses in its
// history and may copy them to other devices, so the search and a partner or
// an account as typed, which can name a person, stay out. Those that are
// entries go by their number.
export function addressQuery(query) {
  const { filters } = queriedList(query);
  for (const key of ["partner", "account"]) if (!/^[0-9a-f-]{36}$/.test(filters[key] || "")) delete filters[key];
  return listQuery({ filters });
}

// Whom a booking is with: the contact it names, else that of the receivable or
// invoice it settles, else the payer or issuer as typed. A typed name that is
// a contact's leads to the contact. "" for none, as for an anonymous donation.
export function partnerOf(rows) {
  const byID = new Map(rows.map((r) => [r.ID, r])), contacts = rows.filter((r) => r.Kind === "contact"), data = new Map(contacts.map((r) => [r.ID, r.Data]));
  // Of two contacts with one name, one in use counts before an archived one.
  const named = new Map([true, false].flatMap((retired) => contacts.filter((r) => !!r.Data.Retired === retired)).map((r) => [sameWords(r.Data.Label), r.ID]));
  const known = (partner) => {
    const contact = mergedContact(data, data.has(partner) ? partner : named.get(partner));
    return data.has(contact) ? contact : partner;
  };
  return ({ Kind, Data }) => {
    if (Kind === "attachment" || Data.Status === "Anonym") return "";
    // An imported payment refers to its statement and names its invoice beside it.
    const settled = [Data.Reference, Data.Fields?.bill].map((id) => byID.get(id)?.Data.Contact).find(Boolean);
    return known(Data.Contact || settled || sameWords(Data.Fields?.issuer || Data.Fields?.payer));
  };
}
// What to call a partner: by the contact's name, else as an entry has it.
function partnerNaming(rows) {
  const contacts = new Map(rows.filter((r) => r.Kind === "contact").map((r) => [r.ID, r.Data.Label]));
  return (key, { Fields } = {}) =>
    !key ? "" : contacts.get(key) || [Fields?.issuer, Fields?.payer].find((name) => name && sameWords(name) === key) || "";
}
// The name of whom a booking is with, "" for none.
export function partnerNames(rows) {
  const partner = partnerOf(rows), name = partnerNaming(rows);
  return (row) => name(partner(row), row.Data);
}
// The partners of the entries of these kinds, by name, each with its number of
// entries: what a list with this filter alone shows.
export function bookingPartners(rows, kinds) {
  const partner = partnerOf(rows), name = partnerNaming(rows), found = new Map();
  for (const row of rows) {
    const key = kinds.includes(row.Kind) ? partner(row) : "";
    if (!key) continue;
    const known = found.get(key) || { key, name: name(key, row.Data), count: 0 };
    known.count++;
    found.set(key, known);
  }
  return [...found.values()].sort((a, b) => byName(a.name, b.name));
}

// Filters kept by name, for one account in this browser. Days, accounts, bars
// and events are those of one workspace, where alone such a filter is offered.
export const boundToSpace = (filters) => ["from", "until", "account", "bar", "event"].some((key) => filters[key]);
export const sameList = (a, b) => listQuery(a) === listQuery(b);
export const keptAtMost = 20, keptName = 40;
export const keptFull = "You have saved " + keptAtMost + " filters, the most there can be. Delete one first.";
const storeKey = (user) => "bonfire-filters:" + user;
export function keptFilters(user) {
  let list = null;
  try {
    list = JSON.parse(localStorage.getItem(storeKey(user)));
  } catch {
    // Unreadable, or a browser that keeps nothing: no filter is kept.
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((kept) => typeof kept?.name === "string" && kept.name.trim() && typeof kept.query === "string")
    .slice(0, keptAtMost)
    .map((kept) => ({ name: kept.name.trim().slice(0, keptName), space: typeof kept.space === "string" ? kept.space : "", ...queriedList(kept.query) }));
}
export function keepFilters(user, list) {
  const written = JSON.stringify(list.map((kept) => ({ name: kept.name, space: kept.space, query: listQuery(kept) })));
  try {
    localStorage.setItem(storeKey(user), written);
  } catch {
    throw Error("This browser keeps no data for BONFIRE, so the filter could not be saved.");
  }
}
// A name for a kept filter, or why it cannot be one.
export function keptNameProblem(name, others) {
  if (others.length >= keptAtMost) return keptFull;
  if (!name) return "Enter a name for the filter.";
  if (others.some((other) => sameWords(other) === sameWords(name))) return "A saved filter with this name exists already.";
  return "";
}
