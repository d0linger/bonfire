// @ts-check
// Money given for one purpose only, such as a donation for a piece of equipment: the list of it and the form for one amount
// (server/earmarked_funds.go). The overview takes it off what is free to spend (free-money.js). Loaded when it is opened.
import { amountBox, amountInput, dat, esc, eur, icon, own, typedCents, verbatim } from "./shared.js";

/**
 * @typedef {import("./free-money.js").Fund} Fund
 * @typedef {{
 *   api: (body: object) => Promise<unknown>, action: (run: () => unknown) => Promise<void>, dialog: HTMLDialogElement, show: (title: string, content: string) => void,
 *   funds: () => Fund[] | null, again: () => Promise<void>, saved: (said: string) => Promise<void>, confirm: (title: string, body: string, act: string) => Promise<boolean>,
 * }} Page funds: the list as last read, null where it is kept elsewhere by now. again: reads the workspace anew. saved: shows the overview as it is now
 */

const title = "Money with a purpose";
const key = (/** @type {string} */ act, /** @type {string} */ text, look = "secondary") => '<button type="button" class="' + look + '" data-fund="' + act + '">' + text + "</button>";

/** What is kept, or the form where nothing is. @param {Page} page */
export function openFunds(page) {
  const funds = page.funds() || [];
  if (!funds.length) return editFund(page);
  page.show(title, '<div id="earmarked-list"><p class="muted"><span>It is part of the balance, but not free to spend.</span> <span>Once it is spent, take it off the list.</span></p>' +
    '<ul class="booking-lines fund-lines">' + funds.map((fund, i) => '<li><button type="button" class="booking-line" data-fund-at="' + i + '"><span><strong>' + own(fund.Purpose) + "</strong><strong>" + esc(eur(fund.Amount)) + "</strong><small>" +
      esc("Noted on " + dat(fund.Since)) + "</small></span>" + icon("ChevronRight") + "</button></li>").join("") + '</ul><div class="actions">' + key("new", "Add another amount", "") + '<button type="button" class="secondary" data-act="cancel">Close</button></div></div>');
  page.dialog.querySelector("#earmarked-list")?.addEventListener("click", ({ target }) => {
    const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (target).closest("[data-fund-at], [data-fund]"));
    if (b) page.action(() => editFund(page, b.dataset.fundAt ? funds[Number(b.dataset.fundAt)] : undefined));
  });
}

/** @param {Page} page @param {Fund} [fund] the one to correct */
function editFund(page, fund) {
  const listed = !!page.funds()?.length;
  page.show(title, '<form id="earmarked-fund"><p class="muted form-wide"><span>Money given for one purpose only, such as a donation for a piece of equipment.</span> <span>It stays in the balance, but the overview does not count it as free.</span></p>' +
    '<div class="form"><label class="form-wide"><span class="required-label">What is it for?</span><input name="Purpose" required minlength="3" maxlength="120" autocomplete="off" value="' + esc(fund?.Purpose || "") + '"></label>' +
    '<label><span class="required-label">Amount</span>' + amountBox('name="Amount" placeholder="0,00" required value="' + (fund ? amountInput(fund.Amount) : "") + '"') + "</label></div>" +
    '<div class="actions"><button>Save</button>' + (fund ? key("gone", "Take off the list") : "") + (listed ? key("back", "Back") : '<button type="button" class="secondary" data-act="cancel">Cancel</button>') + "</div></form>");
  const form = /** @type {HTMLFormElement} */ (page.dialog.querySelector("#earmarked-fund")), input = (/** @type {string} */ name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
  // Sent again after an answer that got lost, it is the same amount.
  const ID = fund?.ID || crypto.randomUUID(), Revision = fund?.Revision || 0;
  const send = async (/** @type {object} */ body, /** @type {string} */ said) => {
    try {
      await page.api({ ID, Revision, ...body });
    } catch (/** @type {any} */ error) {
      if (error.status !== 409) throw error;
      // Somebody else has dealt with it, or another year runs by now: the list shows how it is.
      await page.again();
      if (page.funds()) openFunds(page);
      throw error;
    }
    await page.saved(said);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    page.action(() => send({ Purpose: input("Purpose").value.trim(), Amount: typedCents(input("Amount").value) }, "Saved. The overview does not count this money as free."));
  });
  form.addEventListener("click", ({ target }) => {
    const act = /** @type {HTMLElement} */ (target).closest("[data-fund]")?.getAttribute("data-fund");
    // Not while a save is on its way: it closes the window once it is through.
    if (act === "back") page.action(() => openFunds(page));
    if (act === "gone" && fund) page.action(async () => {
      if (await page.confirm("Take it off the list?", "<p>" + esc(eur(fund.Amount) + " for " + verbatim(fund.Purpose) + " counts as free again. The balance stays as it is.") + "</p>", "Take off the list"))
        await send({ Gone: true }, "Taken off the list. The balance stays as it is.");
    });
  });
}
