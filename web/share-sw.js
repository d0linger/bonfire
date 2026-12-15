// Receives a receipt shared from the phone's share sheet, where BONFIRE is
// installed as an app (Web Share Target). This worker serves nothing else and
// keeps no copy of the app: its scope is /share/ only. The shared file waits
// in a cache of its own, under a key of its own, until the page, signed in,
// puts it into a new supporting document. The page then holds it under
// /share/open/, which no share here touches, until that document is saved or
// discarded, and removes that receipt and no other.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// Shares are handled one after the other, in the order they arrive, so an
// earlier one that fails cannot remove a later receipt.
let queue = Promise.resolve();
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== location.origin || url.pathname !== "/share/receipt") return;
  const handled = queue.then(async () => {
    // A receipt is one file: several shared at once are refused as a
    // whole, so none is taken for a booking it does not belong to.
    let reason = "";
    try {
      const data = await event.request.formData();
      // Every file counts, an empty one too: one receipt, and not empty.
      const files = data.getAll("file").filter((value) => value instanceof File);
      if (files.length > 1) reason = "several";
      if (files.length !== 1 || files[0].size === 0) throw new TypeError();
      const [file] = files;
      // A document takes 4 MiB; a photo is reduced to that, from a size a
      // phone's camera takes. A photo is told by its first bytes, as the app
      // tells it, whatever type the share gave it.
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const begins = (bytes) => bytes.every((b, i) => head[i] === b);
      const photo = !begins([0x25, 0x50, 0x44, 0x46]) &&
        (begins([0xff, 0xd8, 0xff]) || begins([0x89, 0x50, 0x4e, 0x47]) || file.type.startsWith("image/"));
      if (file.size > (photo ? 40 << 20 : 4 << 20)) {
        reason = "large";
        throw new RangeError();
      }
      const cache = await caches.open("share-pending");
      // A later share that is kept ends the note of an earlier failure and
      // replaces a receipt still waiting.
      await cache.delete("/share/failed");
      for (const waiting of await cache.keys())
        if (new URL(waiting.url).pathname.startsWith("/share/pending")) await cache.delete(waiting);
      await cache.put(
        "/share/pending/" + crypto.randomUUID(),
        new Response(file, {
          headers: {
            "Content-Type": file.type || "application/octet-stream",
            "X-File-Name": encodeURIComponent(file.name || "receipt"),
            // A receipt not taken soon after the share is dropped, so it
            // never reaches someone who signs in later.
            "X-Shared-At": String(Date.now()),
          },
        }),
      );
    } catch {
      // A share that cannot be kept opens the app with a note to share it
      // again; an older receipt still waiting is not taken for this one.
      try {
        const cache = await caches.open("share-pending");
        for (const waiting of await cache.keys())
          if (new URL(waiting.url).pathname.startsWith("/share/pending")) await cache.delete(waiting);
        await cache.put("/share/failed", new Response("", { headers: { "X-Shared-At": String(Date.now()), "X-Reason": reason } }));
      } catch {
        // Without storage for the note the address carries it instead.
        return Response.redirect("/?share=lost#Journal", 303);
      }
    }
    return Response.redirect("/#Journal", 303);
  });
  queue = handled.catch(() => {});
  event.respondWith(handled);
});
