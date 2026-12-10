import { esc } from "./workplace.js";

// The picture behind the sign-in card, one for each theme. The stylesheet
// shows the built-in line drawing; the server may name another picture or
// none. The sign-in page is public, and so is the picture.
const themes = [
  ["light", "Light mode"],
  ["dark", "Dark mode"],
];
const choices = [
  ["linie", "Line drawing"],
  ["flaechig", "Flat drawing"],
  ["upload", "Picture of your own"],
  ["none", "No picture"],
];
const limit = 1536 * 1024;
const widest = 2560;
const address = /^\/(?:backdrops|api\/appearance\/file)\/[\w.-]+$/;

// For each theme, the number of the save whose answer the page shows, 0 before
// any. Saves are numbered as they are sent, also across panels opened again;
// an answer is shown only for its own theme and only if no later save of that
// theme is shown already.
const shown = { light: 0, dark: 0 };
let sent = 0;

function showPicture(theme, picture) {
  const url = picture?.url;
  document.documentElement.style.setProperty(
    "--backdrop-" + theme,
    typeof url === "string" && address.test(url) ? 'url("' + url + '")' : "none",
  );
}

let requested = false;
export function loadBackdrop(api) {
  if (requested) return;
  requested = true;
  // A theme saved in this page meanwhile keeps the save's newer picture.
  api("appearance").then(
    (pictures) => {
      for (const [theme] of themes) if (!shown[theme]) showPicture(theme, pictures?.[theme]);
    },
    () => {
      requested = false;
    },
  );
}

// The browser decodes the picture, reduces it to the width a screen needs and
// stores it again. That also leaves out what the file carried besides the
// picture, such as where and when it was taken.
async function prepare(file) {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This file is no picture the browser can open.");
  });
  // Only the width is limited: a tall picture keeps the width it needs.
  const scale = Math.min(1, widest / bitmap.width);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  // The server's limits apply to the reduced picture. They are checked before
  // it is drawn, so a picture far too tall never takes up a canvas.
  const refused =
    width < 960 || height < 540
      ? "Use a picture of at least 960 × 540 pixels once reduced to 2560 pixels wide."
      : height > 4096
        ? "Use a picture of at most 4096 pixels high once reduced to 2560 pixels wide."
        : "";
  if (refused) {
    bitmap.close();
    throw new Error(refused);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  // A browser that cannot write WebP returns PNG instead; JPEG is the fallback.
  for (const [type, quality] of [
    ["image/webp", 0.86],
    ["image/jpeg", 0.86],
    ["image/jpeg", 0.7],
  ]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    if (blob?.type === type && blob.size <= limit) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error("The picture is larger than 1.5 MB.");
}

function base64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// Saves still on their way, also those of a panel left meanwhile. A panel
// opened again waits for them, so it reads and shows what they saved.
const pending = new Set();

export async function mountAppearance(host, { api }) {
  if (pending.size) {
    host.textContent = "Saving the picture…";
    await Promise.allSettled(pending);
  }
  let pictures = await api("appearance");
  host.classList.add("ap");
  function panel(theme, label) {
    const current = pictures[theme] || {};
    return (
      '<section class="ap-theme"><h2>' +
      label +
      '</h2><div class="ap-preview ap-' +
      theme +
      '">' +
      (current.url && address.test(current.url)
        ? '<img alt="" src="' + esc(current.url) + '">'
        : "<span>No picture</span>") +
      '</div><form data-ap-form="' +
      theme +
      '"><fieldset><legend>Picture</legend>' +
      choices
        .map(
          ([value, text]) =>
            '<label class="ap-choice"><input type="radio" name="choice" value="' +
            value +
            '"' +
            (current.choice === value ? " checked" : "") +
            ">" +
            text +
            "</label>",
        )
        .join("") +
      '</fieldset><label>Picture from this computer<input type="file" name="picture" accept="image/webp,image/jpeg,image/png"></label><p class="muted">WebP, JPEG or PNG. Wider pictures are reduced to 2560 pixels; the result must be at least 960 × 540 and at most 4096 pixels high.</p><button class="primary">Save</button></form></section>'
    );
  }
  host.innerHTML =
    '<div class="page-head"><div><h1>Appearance</h1><p>The picture behind the sign-in card, for light and for dark mode.</p></div></div><p class="ap-public">Everyone who opens the sign-in page sees this picture, also without an account. Only use a picture you may show publicly.</p><p role="status" aria-live="polite"></p><div class="ap-themes">' +
    themes.map(([theme, label]) => panel(theme, label)).join("") +
    "</div>";
  const status = host.querySelector('[role="status"]');
  // Picking a file chooses the picture of your own.
  host.onchange = (e) => {
    const form = e.target.closest("[data-ap-form]");
    if (form && e.target.name === "picture" && e.target.files.length)
      form.querySelector('input[value="upload"]').checked = true;
  };
  host.onsubmit = (e) => {
    const form = e.target.closest("[data-ap-form]");
    if (!form) return;
    e.preventDefault();
    const saving = save(form);
    pending.add(saving);
    const done = () => pending.delete(saving);
    saving.then(done, done);
  };
  async function save(form) {
    const theme = form.dataset.apForm;
    const choice = new FormData(form).get("choice");
    const file = form.elements.picture.files[0];
    // The saved panel stays as it was sent until the answer arrives; the
    // other panel stays open and may save at the same time.
    const controls = [...form.elements].filter((control) => !control.disabled);
    for (const control of controls) control.disabled = true;
    try {
      const body = { theme, choice };
      if (choice === "upload") {
        if (!file) throw new Error("Choose a picture from this computer.");
        body.picture = base64(await prepare(file));
      }
      // Only the saved theme is taken from the answer: an answer that arrives
      // after one of a later save of the other theme would show that one's
      // older picture.
      const number = ++sent;
      const saved = await api("admin/appearance", body);
      pictures = { ...pictures, [theme]: saved[theme] };
      if (number > shown[theme]) {
        shown[theme] = number;
        showPicture(theme, saved[theme]);
      }
      // Only the saved panel is drawn again: the other one keeps what was
      // chosen there and not saved yet.
      const own = form.closest(".ap-theme");
      // The keyboard goes on at the saved panel's button, which is replaced,
      // unless it has moved to the other panel meanwhile.
      const active = document.activeElement;
      const refocus = !active || active === document.body || own.contains(active);
      own.outerHTML = panel(theme, themes.find(([key]) => key === theme)[1]);
      status.textContent = "Saved. The sign-in page shows the new picture.";
      if (refocus) host.querySelector('[data-ap-form="' + theme + '"] button.primary')?.focus();
    } catch (err) {
      // The form keeps its choice and file for another attempt.
      status.textContent = err.message;
      for (const control of controls) control.disabled = false;
    }
  }
}
