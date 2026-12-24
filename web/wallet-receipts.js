import { amountInput, counted, paidFromTakings, pooledRevenue, eur, poolCount } from "./domain.js";
import { amountBox } from "./amount-field.js";
export function cashSettlement(rows, wallet) {
  const target = wallet ? "settlement:" + wallet : "settlement-total";
  const posted = rows.find(r => r.ID === target);
  const countedCash = wallet ? counted(rows.filter(r => r.ID !== target), wallet) : pooledRevenue(rows);
  const linked = rows.reduce((n,r) => n+(r.Kind==="wallet-link" && r.Data.Wallet===wallet ? r.Data.Amount : 0),0);
  const posting = posted?.Data.Amount || 0;
  const counts = rows.filter(r => r.Kind === "count");
  const phase = name => counts.find(r => r.Data.Phase === name && (r.Data.Wallet || "") === wallet)?.Data;
  const opening = phase("Anfang")?.Amount ?? (!wallet && countedCash != null
    ? counts.filter(r => r.Data.Phase === "Anfang").reduce((n,r) => n+r.Data.Amount,0) : null);
  const closing = phase("Ende");
  // What the till paid for the event stays there; the rest is the cash to hand over.
  // Until the count is known, its takings may cover all of it.
  const kept = paidFromTakings(rows, wallet, countedCash ?? Infinity);
  return {target, posted, countedCash, linked, posting, opening, closing, kept,
    due: countedCash==null ? null : countedCash-kept,
    remaining: countedCash==null ? null : countedCash-linked-posting};
}
/** The description of a wallet's settlement; a long name is cut to the 200 characters one holds, as the server does. @param {string} wallet its name */
export const settlementLabel = (wallet) => [..."Bar settlement " + wallet].slice(0, 200).join("");
export function allocationFields() {
  return '<label>Cashbook receipt<select name="receipt" aria-label="Cashbook receipt" required></select></label>'+
   '<div class="actions"><button type="button" data-receipt-prev>Previous receipts</button><button type="button" data-receipt-next>More receipts</button></div>'+
   '<p data-receipt-balance aria-live="polite"></p><label>Amount allocated to this count in EUR'+amountBox('name="allocation" required')+'</label>'+
   '<label>Reason for correction<input name="linkReason" maxlength="500"></label>';
}

export function bindReceiptChoices(form, search, initial, fetchReceipts) {
  const field = form.elements.receipt;
  const status = form.querySelector("[data-receipt-balance]");
  const previous = form.querySelector("[data-receipt-prev]");
  const next = form.querySelector("[data-receipt-next]");
  let position = 0, generation = 0;
  function display(batch) {
    form.receipts = batch.slice(0,100);
    field.replaceChildren(new Option("Select a receipt",""));
    for (const item of form.receipts) {
      const reference = item.Reference || "Entry " + item.ID;
      field.add(new Option([item.Date,item.Label,item.Workspace,reference,eur(item.Total)].join(" · "), item.ID));
    }
    previous.hidden = position === 0;
    next.hidden = batch.length <= 100;
    field.onchange();
  }
  async function load(page) {
    const serial = ++generation;
    field.disabled = previous.disabled = next.disabled = true;
    try {
      const items = await fetchReceipts(search.value,page);
      if (!form.isConnected || serial !== generation) return;
      position = page;
      display(items);
      previous.disabled = previous.hidden;
      next.disabled = next.hidden;
    } catch {
      if (form.isConnected && serial === generation) {
        position = 0;
        display([]);
        status.textContent = "Search failed. Change the search to retry.";
      }
    } finally {
      if (serial === generation) field.disabled = false;
    }
  }
  field.onchange = () => {
    const receipt = form.receipts.find(item => item.ID === field.value);
    const twin = receipt && form.receipts.some(item => item.ID !== receipt.ID && item.Date === receipt.Date &&
      item.Total === receipt.Total && item.Label === receipt.Label);
    // The warning is a statement of its own, so each part reads correctly in either language.
    status.textContent = receipt
      ? "Available for this wallet " + eur(receipt.Available) + " · Already assigned here " + eur(receipt.Assigned) +
        (twin ? " · Another receipt has the same date, description and amount. Check the source reference before assigning." : "")
      : (form.receipts.length ? "Select the actual receipt." : "No matching cashbook income within your access.");
    if (form.elements.allocation) form.elements.allocation.value = receipt?.Assigned ? amountInput(receipt.Assigned) : "";
    if (form.elements.linkReason) form.elements.linkReason.required = !!receipt?.Revision;
    form.onreceipt?.(receipt);
  };
  search.oninput = () => load(0);
  previous.onclick = () => load(position-1);
  next.onclick = () => load(position+1);
  display(initial);
}

// The counts whose cash is not, or no longer exactly, in the general cashbook,
// or whose posting in the event is not what stays there: all wallets together
// where they were counted together, else each counted wallet.
export function handoverTargets(rows) {
  const pooled = poolCount(rows, "Anfang") || poolCount(rows, "Ende");
  const wallets = pooled ? [""] : rows.filter(r => r.Kind === "wallet").map(r => r.ID);
  return wallets.filter(id => {
    const a = cashSettlement(rows, id);
    // A posting of more than what stays in the event still has to go.
    // With nothing left to hand over, what was handed over is released.
    return a.due != null && (a.due > 0 ? a.due !== a.linked || a.posting !== a.kept : a.due === 0 && a.linked > 0);
  });
}
// The handover dialog: a new receipt in the cashbook, or one entered there
// already; the observed balance follows where the event keeps a total.
export function handoverFields(ledgerAccounts, eventEnds, observed) {
  const choice = ledgerAccounts ? "" :
    '<label>Receipt in the cashbook<select name="source" aria-label="Receipt in the cashbook">' +
    '<option value="new">Book a new cash receipt</option><option value="existing">Use a receipt already entered</option></select></label>';
  return choice +
    '<div data-handover-new' + (ledgerAccounts ? " hidden" : "") + '><label><span class="required-label">Handover date</span><input name="date" type="date" value="' + eventEnds + '"></label></div>' +
    '<div data-handover-existing' + (ledgerAccounts ? "" : " hidden") + '><label>Find by description, date or reference<input type="search" data-receipt-search></label>' +
    '<label>Cashbook receipt<select name="receipt" aria-label="Cashbook receipt"></select></label>' +
    '<div class="actions"><button type="button" data-receipt-prev>Previous receipts</button><button type="button" data-receipt-next>More receipts</button></div>' +
    '<p data-receipt-balance aria-live="polite"></p></div>' +
    '<p data-handover-amount aria-live="polite"></p>' +
    (observed == null ? "" : '<label><input type="checkbox" name="observe" checked> <span data-handover-observed>Set the observed balance to ' + eur(observed) + '</span></label>') +
    '<label><span data-handover-reason>Note (optional)</span><input name="reason" maxlength="500"></label>';
}
