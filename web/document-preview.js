// Render the generated Word file inside the local renderer's isolated document.
export async function displayProof(host, blob) {
  const frame = document.createElement("iframe");
  frame.title = "Draft print preview";
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const id = crypto.randomUUID();
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      removeEventListener("message", receive);
      if (error) {
        frame.remove();
        reject(Error(error));
      } else resolve();
    };
    const receive = (event) => {
      if (
        event.origin !== location.origin ||
        event.source !== frame.contentWindow ||
        event.data?.id !== id
      )
        return;
      // A frame as tall as its sheets leaves no empty band below a short page.
      const ratio = Number(event.data.ratio);
      if (ratio > 0 && ratio < 100)
        frame.style.setProperty("--sheet-ratio", String(ratio));
      finish(event.data.error);
    };
    const timer = setTimeout(
      () => finish("Could not load the print preview."),
      30000,
    );
    addEventListener("message", receive);
    frame.onload = () =>
      frame.contentWindow.postMessage(
        { mode: "preview", id, docx: bytes },
        location.origin,
        [bytes.buffer],
      );
    frame.src = "/word-renderer.html";
    host.replaceChildren(frame);
  });
}
