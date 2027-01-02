import js from "@eslint/js";
import globals from "globals";
import { defineConfig } from "eslint/config";

// Lines of code in a function, without blank lines and comments.
const functionLines = (max) => ({ max, skipBlankLines: true, skipComments: true, IIFEs: true });

export default defineConfig([
  {
    files: ["web/*.js", "tests/*.mjs", "ops/*.mjs", "build.mjs", "eslint.config.mjs"],
    extends: [js.configs.recommended],
  },
  { files: ["web/*.js"], languageOptions: { globals: globals.browser } },
  { files: ["web/app.js"], languageOptions: { globals: { __BONFIRE_RENDER_BUILD__: "readonly" } } },
  { files: ["web/release.js"], languageOptions: { globals: { __BONFIRE_RELEASE__: "readonly" } } },
  { files: ["web/render-original.js"], languageOptions: { globals: { ...globals.node, __BONFIRE_RENDER_BUILD__: "readonly" } } },
  { files: ["web/book-figures.js"], languageOptions: { globals: globals.node } },
  { files: ["web/sw.js"], languageOptions: { globals: { ...globals.serviceworker, CACHE: "readonly", FILES: "readonly" } } },
  { files: ["web/share-sw.js"], languageOptions: { globals: globals.serviceworker } },
  // Playwright tests run page.evaluate callbacks inside the browser.
  { files: ["tests/*.mjs"], languageOptions: { globals: globals.browser } },
  { files: ["tests/*.mjs", "ops/*.mjs", "build.mjs"], languageOptions: { globals: globals.node } },
  // A ratchet on function length. New code keeps to 120 lines; the files
  // below hold longer functions today and keep their current maximum, which
  // is lowered whenever a function there is split. None may grow.
  { files: ["web/*.js"], rules: { "max-lines-per-function": ["error", functionLines(120)] } },
  ...Object.entries({
    "app.js": 1105,
    "admin-backup.js": 435,
    "letter.js": 280,
    "export.js": 360,
    "admin-users.js": 299,
    "layouts.js": 298,
    "admin-audit.js": 273,
    "historical.js": 259,
    "account-security.js": 195,
    "workplace.js": 216,
    "guest-sheets.js": 225,
    "context.js": 176,
    "exchange.js": 131,
  }).map(([file, max]) => ({ files: ["web/" + file], rules: { "max-lines-per-function": ["error", functionLines(max)] } })),
]);
