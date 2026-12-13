// Phones keep the main pages in the quick navigation at the bottom and the rest
// in the sidebar that "More" opens above it; wider screens show the sidebar.

export async function openSidebar(page) {
  if (!(await page.locator("nav").isVisible())) await page.locator("#menu-toggle").click();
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
