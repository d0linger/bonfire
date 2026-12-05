// Phones keep the main pages in the quick navigation at the bottom and the rest
// in the sidebar that "More" opens above it; wider screens show the sidebar.

export async function openSidebar(page) {
  if (!(await page.locator("nav").isVisible())) await page.locator("#menu-toggle").click();
}

// Opens a page by the name of its navigation entry, wherever it is shown.
export async function openPage(page, name) {
  const tab = page.locator("#tabbar").getByRole("button", { name, exact: true });
  // Right after a load neither the bar nor the sidebar may show yet.
  await page.locator("#tabbar button").or(page.locator("nav")).filter({ visible: true }).first().waitFor();
  if (await tab.isVisible()) {
    await tab.click();
    return;
  }
  await openSidebar(page);
  await page.locator("nav").getByRole("button", { name, exact: true }).click();
}
