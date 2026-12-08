// Caliber's service worker.
//
// It never stores the store's pages or records: every request goes to the network as before.
// It is here for two things:
// 1. Chrome and Edge offer their one-click install dialog only to sites that have one.
// 2. When the internet is down, the app shows a plain "No internet connection" page
//    (public/offline.html) instead of the browser's error page.
//
// Only full page loads pass through it. The app's data requests, form saves, pictures and
// downloads never do. When offline.html changes, change VERSION so browsers fetch the new copy.
//
// To switch it off for everyone, replace this whole file with these two lines and deploy:
//   self.addEventListener("install", () => self.skipWaiting());
//   self.addEventListener("activate", () => self.registration.unregister());

const VERSION = "1";
const CACHE = `caliber-offline-${VERSION}`;
const OFFLINE_PAGE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_PAGE, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith("caliber-offline-") && k !== CACHE);
    await Promise.all(old.map((k) => caches.delete(k)));
    // Starts each page request while this worker wakes up, so pages load no slower.
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return; // not a page load: straight to the network
  event.respondWith((async () => {
    try {
      return (await event.preloadResponse) || (await fetch(event.request));
    } catch {
      // No connection. Server errors are not caught here: they come back as normal pages.
      return (await caches.match(OFFLINE_PAGE)) || Response.error();
    }
  })());
});
