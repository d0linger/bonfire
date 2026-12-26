// Files the browser saves, and base64 for files sent inside JSON.
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// A PDF to print shows in a tab of its own. The tab opens with the click, as
// the browser allows none later, and names what it waits for. Where none
// opens, or none would show a PDF, the file is saved instead. Its address
// stays valid, so the tab can still be reloaded or saved from.
export function pdfTab(waiting) {
  let tab = navigator.pdfViewerEnabled && !matchMedia("(display-mode: standalone)").matches ? window.open("", "_blank") : null;
  if (tab) tab.document.body.textContent = waiting;
  return {
    show(blob, name) {
      if (!tab || tab.closed) return download(blob, name);
      tab.location.replace(URL.createObjectURL(blob));
      tab = null;
    },
    // Closes a tab that waits for nothing any more.
    drop() {
      tab?.close();
    },
  };
}
// A chosen file is refused by its size before the browser reads it.
export function checkSize(file, mib) {
  if (file.size > mib << 20) throw Error("The file exceeds " + mib + " MiB.");
}
export async function b64(blob) {
  return new Promise((ok, no) => {
    const f = new FileReader();
    f.onload = () => ok(f.result.split(",")[1]);
    f.onerror = () => no(f.error);
    f.readAsDataURL(blob);
  });
}
export function from64(value, type) {
  return new Blob([Uint8Array.from(atob(value), (c) => c.charCodeAt(0))], {
    type,
  });
}
