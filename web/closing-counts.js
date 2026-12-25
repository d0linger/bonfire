// Closing counts, one wallet after the other: how far the counting is, which
// wallet comes next, what was just saved, and all takings at the end. What a
// wallet took shows once its count is saved, so nobody counts towards it.
import { eur } from "./domain.js";
import { verbatim } from "./i18n.js";
import { cashSettlement } from "./wallet-receipts.js";
import { own, uncountedWallets, walletsByBar } from "./workplace.js";

const inOrder = (rows) => [...walletsByBar(rows).values()].flat();

// The title of a closing count names its wallet, and which of how many it is.
export function countTitle(rows, wallet) {
  const wallets = inOrder(rows), left = uncountedWallets(rows).length, chosen = wallets.find((w) => w.ID === wallet);
  return ["Count closing balance", chosen && verbatim(chosen.Data.Label), left && wallets.length > 1 && wallets.length - left + 1 + " of " + wallets.length + " wallets"]
    .filter(Boolean)
    .join(" · ");
}

// The wallet to count after another: the next one of the table without a
// closing count, from the top again after the last.
export function nextWallet(rows, after) {
  const left = uncountedWallets(rows), order = inOrder(rows).map((w) => w.ID);
  return left.find((w) => order.indexOf(w.ID) > order.indexOf(after)) || left[0];
}

export function savedCount(rows, wallet) {
  const { closing, countedCash } = cashSettlement(rows, wallet);
  return "Saved: " + verbatim(rows.find((r) => r.ID === wallet).Data.Label) + " · Closing count: " + eur(closing.Amount) +
    (countedCash == null ? "" : " · Cash takings: " + eur(countedCash));
}

// Each wallet's count, what it would have held without takings, and the
// takings; empty while one is not counted on its own, and for an event with a
// single wallet, which has no more to add.
export function countSummary(rows) {
  const list = inOrder(rows).map((w) => [own(w.Data.Label), cashSettlement(rows, w.ID)]);
  if (list.length < 2 || list.some(([, a]) => !a.closing)) return "";
  const cell = (label, value, total) =>
    '<td class="num' + (total ? " total-row" : "") + '" data-label="' + label + '">' + (value == null ? '<span class="unknown">Pending</span>' : eur(value)) + "</td>";
  const line = (name, closing, taken, total = false) =>
    '<tr><th scope="row">' + name + "</th>" + cell("Closing count", closing, total) + cell("Expected without takings", taken == null ? null : closing - taken) + cell("Cash takings", taken) + "</tr>";
  const sum = (values) => (values.some((v) => v == null) ? null : values.reduce((a, b) => a + b, 0));
  return '<div class="list wallet-table"><table><thead><tr><th scope="col">Wallet</th><th scope="col" class="num">Closing count</th><th scope="col" class="num">Expected without takings</th><th scope="col" class="num">Cash takings</th></tr></thead><tbody>' +
    line("All wallets", sum(list.map(([, a]) => a.closing.Amount)), sum(list.map(([, a]) => a.countedCash)), true) +
    list.map(([name, a]) => line(name, a.closing.Amount, a.countedCash)).join("") + "</tbody></table></div>";
}
