// Receives a receipt shared from the phone's share sheet, where BONFIRE is
// installed as an app (Web Share Target). This worker serves nothing else and
// keeps no copy of the app: its scope is /share/ only. The shared file waits
// in a cache of its own until the page, signed in, takes it into a new
// supporting document; the page then removes it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== location.origin || url.pathname !== "/share/receipt") return;
  event.respondWith(
    (async () => {
      try {
        const data = await event.request.formData();
        const file = data.getAll("file").find((value) => value instanceof File && value.size > 0);
        if (!file) throw new TypeError();
        {
          const cache = await caches.open("share-pending");
          await cache.put(
            "/share/pending",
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
        }
      } catch {
        // A share that cannot be kept opens the app with a note to share it
        // again; an older receipt still waiting is not taken for this one.
        try {
          const cache = await caches.open("share-pending");
          await cache.delete("/share/pending");
          await cache.put("/share/failed", new Response("", { headers: { "X-Shared-At": String(Date.now()) } }));
        } catch {
          // Without any storage the app opens as it is.
        }
      }
      return Response.redirect("/#Journal", 303);
    })(),
  );
});
