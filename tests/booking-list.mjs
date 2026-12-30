// The list of bookings: its filters unfold below their button, its search
// applies while it is typed, and what is needed less often stands in a menu.

export async function openFilters(page) {
  const toggle = page.locator('[data-act="filterBox"]');
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
}

export const showEntries = (page) => page.locator("#filter-box .actions button").click();

// Does something with the list by its data-act: with the button above it, or
// from the menu "More" that holds the others and, on a phone, all of them.
export async function listAction(page, act) {
  const own = page.locator('.list-actions > [data-act="' + act + '"]'), menu = page.locator(".list-actions .menu");
  await menu.waitFor();
  if (await own.isVisible()) return own.click();
  await menu.locator("summary").click();
  await menu.locator('[data-act="' + act + '"]').click();
}

// Opens the form of the page's own button. A phone does without that one, as
// its quick navigation records.
export async function recordBooking(page) {
  const own = page.locator('article [data-act="focusEntry"]').first(), quick = page.locator('#tabbar [data-act="quickRecord"]');
  await own.or(quick).filter({ visible: true }).first().waitFor();
  if (await own.isVisible()) return own.click();
  await quick.click();
  await page.locator('#entry-dialog [data-quick-kind="any"]').click();
}

// The line of a booking in the list, by the name that opens its details.
export const bookingLine = (page, name) => page.locator("[data-booking-detail]").and(page.getByRole("button", { name, exact: true }));
