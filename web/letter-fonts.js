// The letters' typeface, Carlito, loaded the first time a letter is made. The
// server's renderer is built with the same two files embedded (see build.mjs).
import { letterErrors } from "./letter-errors.js";

let loading;
function base64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export function letterFonts() {
  loading ||= Promise.all(
    ["regular", "bold"].map(async (face) => {
      const response = await fetch("/fonts/carlito-" + face + ".ttf").catch(() => null);
      if (!response?.ok) throw letterErrors.typeface();
      return base64(new Uint8Array(await response.arrayBuffer()));
    }),
  ).then(
    ([regular, bold]) => ({ regular, bold }),
    (error) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
