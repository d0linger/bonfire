// Phones keep the main pages in the quick navigation at the bottom and the rest
// in the sidebar that "More" opens above it; wider screens show the sidebar.

export async function openSidebar(page) {
  if (!(await page.locator("nav").isVisible())) await page.locator("#menu-toggle").click();
}

// The interface in the other language: its button stands in the top bar, on a
// phone in the menu that "More" opens, which is closed again.
export async function switchLanguage(page) {
  const button = page.locator("#language-mode"), inMenu = !(await button.isVisible());
  if (inMenu) await openSidebar(page);
  await button.click();
  if (inMenu) await page.locator("#menu-toggle").click();
}

// An entry of the navigation: a link where its page has an address, online,
// and a button offline.
export const navEntry = (scope, name) =>
  scope.getByRole("link", { name, exact: true }).or(scope.getByRole("button", { name, exact: true }));

// Opens a page by the name of its navigation entry, wherever it is shown.
export async function openPage(page, name) {
  const tab = navEntry(page.locator("#tabbar"), name);
  // Right after a load neither the bar nor the sidebar may show yet.
  await page.locator("#tabbar :is(button, a)").or(page.locator("nav")).filter({ visible: true }).first().waitFor();
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  await openSidebar(page);
  await navEntry(page.locator("nav"), name).click();
}

// Chooses a fiscal year in the switch and waits until its workspace is read:
// the switch shows the year's overview only after the server answers, so a
// page opened before then would be replaced by it. The page may wait for a
// background sync before it even marks itself busy, so the end is the chosen
// year marked current with the page no longer busy.
export async function chooseFiscalYear(page, id) {
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + id + '"]').click();
  await page.waitForFunction(
    (year) =>
      !document.querySelector('article[aria-busy="true"]') &&
      [...document.querySelectorAll("#fiscal-switch [data-fiscal][aria-current=true]")].some((b) => b.dataset.fiscal === year),
    id,
  );
}

// Holds back the page's own question whether an entry arrived, so what it says
// meanwhile can be looked at for as long as it takes. Returns the release.
export async function holdCheck(page) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/api/online?*", async (route) => {
    if (route.request().method() === "POST" && route.request().postDataJSON()?.CheckOperation) await held;
    await route.fallback();
  });
  return release;
}
