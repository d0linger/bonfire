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
// stays valid while that tab and this page are open, so it can be reloaded or
// saved from. Whoever comes back to this page may have closed it: then, and
// before the next PDF, those whose tabs are closed are let go.
let pdfs = [], signIn = 0;
function releaseClosed() {
  for (const pdf of pdfs) if (pdf.tab.closed) URL.revokeObjectURL(pdf.url);
  pdfs = pdfs.filter((pdf) => !pdf.tab.closed);
  if (!pdfs.length) removeEventListener("focus", cameBack);
}
// A tab counts as closed only a moment after it closes.
const cameBack = () => setTimeout(releaseClosed, 1000);
// The end of a sign-in leaves none open for the next person, and what is still
// being made for one reaches nobody.
export function closePDFs() {
  signIn++;
  for (const { tab, url } of pdfs) {
    tab.close();
    URL.revokeObjectURL(url);
  }
  pdfs = [];
  removeEventListener("focus", cameBack);
}
// Saves a file once it is made, unless the sign-in it was asked for has ended.
export function laterDownload() {
  const asked = signIn;
  return (blob, name) => {
    if (asked === signIn) download(blob, name);
  };
}
export function pdfTab(waiting) {
  releaseClosed();
  const asked = signIn, tab = navigator.pdfViewerEnabled && !matchMedia("(display-mode: standalone)").matches ? window.open("", "_blank") : null;
  const pdf = { tab, url: "" };
  if (tab) {
    tab.document.body.textContent = waiting;
    pdfs.push(pdf);
    // Adding it again changes nothing.
    addEventListener("focus", cameBack);
  }
  return {
    show(blob, name) {
      if (asked !== signIn) return;
      if (!tab || tab.closed) return download(blob, name);
      pdf.url = URL.createObjectURL(blob);
      tab.location.replace(pdf.url);
    },
    // How far it is, for whoever waits in front of the tab. False once that was closed.
    say(text) {
      if (tab?.closed) return false;
      if (tab && !pdf.url) tab.document.body.textContent = text;
      return true;
    },
    // Closes a tab that waits for nothing any more.
    drop() {
      if (!pdf.url) tab?.close();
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
