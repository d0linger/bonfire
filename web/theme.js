// Runs in the head so returning users get their chosen colors on first paint.
// The button steps through light, dark and the system's setting; a device
// that switches by itself in the evening keeps doing so in the third state.
(() => {
  const key = "bonfire-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const meta = document.querySelector('meta[name="theme-color"]');
  const next = { light: "dark", dark: "system", system: "light" };
  const named = { light: "Light", dark: "Dark", system: "As the system" };
  const action = {
    light: "Switch to light mode",
    dark: "Switch to dark mode",
    system: "Follow the system's setting",
  };
  let preference;
  function apply(value) {
    preference = value === "light" || value === "dark" ? value : "system";
    const effective =
      preference === "system"
        ? system.matches
          ? "dark"
          : "light"
        : preference;
    document.documentElement.dataset.theme = effective;
    meta.content = effective === "dark" ? "#222730" : "#ffffff";
    const button = document.getElementById("theme-mode");
    if (button) {
      button.dataset.preference = preference;
      button.setAttribute("aria-label", "Colour scheme: " + named[preference]);
      button.title = action[next[preference]];
    }
  }
  function restore() {
    try {
      apply(localStorage.getItem(key));
    } catch {
      apply("system");
    }
  }
  restore();
  system.addEventListener("change", () => apply(preference));
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) restore();
  });
  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("theme-mode");
    apply(preference);
    // The page behind a receipt's link follows the system and has none.
    button?.addEventListener("click", () => {
      apply(next[preference]);
      try {
        if (preference === "system") localStorage.removeItem(key);
        else localStorage.setItem(key, preference);
      } catch {
        // Browsers with storage disabled keep the choice for this page.
      }
    });
  });
})();
