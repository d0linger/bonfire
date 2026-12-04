// Sample bookings for the template preview. They are document content, never
// interface text, and never reach the server.
// Bookings that exist only to show a template: a preview needs a recipient, an
// amount and prices even in a workspace that has none yet.
export function sampleRows(day) {
  const row = (ID, Kind, Data) => ({ ID, Kind, Revision: 0, Data: { Date: day, ...Data } });
  return [
    row("sample:contact", "contact", { Label: "Muster GmbH", Address: "Musterstraße 1\n1234 Musterort" }),
    row("sample:wallet", "wallet", { Label: "Musterkassa" }),
    row("sample:sponsorship", "sponsorship", {
      Label: "Werbebanner",
      Amount: 10000,
      Contact: "sample:contact",
      Fields: { service: "Werbebanner am Festgelände", due: day },
    }),
    row("sample:payment", "payment", {
      Label: "Teilzahlung",
      Amount: 4000,
      Method: "Bar",
      Reference: "sample:sponsorship",
      Wallet: "sample:wallet",
    }),
    row("sample:donation", "donation", {
      Label: "Spende",
      Amount: 5000,
      Method: "Bar",
      Wallet: "sample:wallet",
      Contact: "sample:contact",
    }),
  ];
}
export const samplePrices = (day) =>
  [
    ["Getränk", "Mineral", "0,5 l", 250],
    ["Getränk", "Apfelsaft", "0,5 l", 300],
    ["Essen", "Bratwürstel", "Portion", 450],
    ["Essen", "Kuchen", "Stück", 300],
  ].map(([Category, Label, Unit, Amount], i) => ({
    ID: "sample:price:" + i,
    Kind: "price",
    Revision: 0,
    Data: { Date: day, Category, Label, Unit, Amount, Status: "Freigegeben" },
  }));
// The booking a template preview shows, by template position.
export const sampleSubject = { 0: "sample:sponsorship", 1: "sample:payment", 2: "sample:donation", 6: "sample:donation" };
