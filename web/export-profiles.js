import contracts from "./contracts.json" with { type: "json" };
export const profiles = [
  "Sponsorship invoice · bank transfer",
  "Sponsorship invoice · cash",
  "Donation receipt · A6",
  "Drinks price cards · 3 per page",
  "Food price cards · 7 per page",
  "Guest price list",
  "Thank-you letter",
  "Cash denomination count",
  "Event financial statement",
  "Closing reconciliation",
  "Journal and supporting documents",
];
// A heading left as the built-in one is the profile's name, in the document's
// language; a heading of one's own stays as written.
export const profileHeading = (index, label, translate) =>
  label && label !== profiles[index] ? label : translate(profiles[index]);
export const profileID = (i) =>
  i === 11
    ? "payment_confirmation_a4"
    : i === 12
      ? "donation_confirmation_a4"
      : contracts[i].id;
