import contracts from "./contracts.json" with { type: "json" };
export const profiles = [
  "Sponsorship invoice · bank transfer",
  "Sponsorship invoice · cash",
  "Donation receipt · A6",
  "Drinks price cards · 3 per page",
  "Food price cards · 7 per page",
  "Guest price list · Letter",
  "Thank-you letter",
  "Cash denomination count",
  "Event financial statement",
  "Closing reconciliation",
  "Journal and supporting documents",
];
export const profileID = (i) =>
  i === 11
    ? "payment_confirmation_a4"
    : i === 12
      ? "donation_confirmation_a4"
      : contracts[i].id;
