// Offline copy of ShadeBell. Raise VERSION whenever a file in FILES changes.
// Network first: with a connection you always get the current files; without one, the saved copy.
const VERSION = "shadebell-2";
const FILES = [
  "./", "index.html", "manifest.webmanifest",
  "css/app.css", "css/print.css",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
  "ui/main.js", "ui/dom.js", "ui/plans.js", "ui/store.js", "ui/board.js", "ui/impact.js", "ui/detail.js",
  "ui/changes.js", "ui/rooms.js", "ui/weather.js", "ui/school.js", "ui/notice.js", "ui/offline.js",
  "data/index.js", "data/dhaka-2024.js", "data/schools.js", "data/io.js", "data/csv.js",
  "engine/heat.js", "engine/roomModel.js", "engine/planner.js", "engine/metrics.js", "engine/explain.js",
  "engine/validate.js", "engine/weather.js",
];
const NETWORK_WAIT_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("shadebell-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith(answer(event));
});

async function answer(event) {
  const { request } = event;
  const cache = await caches.open(VERSION);
  const saved = () => cache.match(request, { ignoreSearch: true });
  const fresh = fetch(request, { cache: "no-cache" }).then(async (response) => {
    // Only files already in the list are kept, so the saved copy never fills up with other things.
    if (response.ok && (await saved())) await cache.put(new URL(request.url).search ? request.url.split("?")[0] : request, response.clone());
    return response;
  });
  event.waitUntil(fresh.catch(() => {}));
  const slow = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS)).then(saved);
  try {
    return (await Promise.race([fresh, slow])) ?? (await fresh);
  } catch {
    return (await saved()) ?? Response.error();
  }
}
