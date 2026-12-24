// Personal Finance App - service worker (PWA)
// Cache-first for the app shell so the app opens fast and works offline
// for the shell; data always comes live from Supabase.
// Gemini audit 3.4: navigation/HTML requests are network-first so a deploy
// shows immediately on first open (the old stale-while-revalidate shell made
// returning users see the previous version until a second reload).
const CACHE = "masum-finance-v5";
// Cache Storage is shared by every app on this origin
// (itsmebillah.github.io also serves the portfolio and other project
// pages), so this worker may only ever delete its own caches.
const CACHE_PREFIX = "masum-finance-";
const SHELL = ["./", "./index.html", "./config.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];
// The shell is useless without the page itself; the icons/manifest are
// nice to have and must not be able to block the whole install.
const CRITICAL_SHELL = ["./index.html"];

function shellUrl() {
  return new URL("./index.html", self.location.href).href;
}

function offlineResponse() {
  return new Response("Offline and no cached copy is available.", {
    status: 504,
    statusText: "Gateway Timeout",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// Only plain 200 responses may be stored: cache.put() throws for a 206
// partial response (range request) and for "Vary: *", and an unhandled
// rejection here would surface as a failed fetch. A failed cache write
// must never break the response the page is waiting for.
async function putInCache(request, response) {
  if (!response || response.status !== 200) return;
  const cacheControl = response.headers && response.headers.get("Cache-Control");
  if (cacheControl && /(?:^|,)\s*no-store\b/i.test(cacheControl)) return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
  } catch (err) {
    // Best effort only; the network response is still returned as-is.
  }
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Cache entries one by one instead of cache.addAll(): addAll is
      // atomic, so one missing icon used to fail the entire install and
      // leave the app with no offline shell and no update at all.
      const results = await Promise.allSettled(SHELL.map((url) => cache.add(url)));
      const criticalFailed = CRITICAL_SHELL.some(
        (url) => results[SHELL.indexOf(url)].status === "rejected"
      );
      if (criticalFailed) {
        // Keep the previous worker (if any) rather than activating one
        // whose shell cannot open offline; install is retried later.
        throw new Error("Critical app shell could not be cached");
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Only handle same-origin GET requests; Supabase/API calls go to network.
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  const isNav =
    e.request.mode === "navigate" ||
    url.pathname.endsWith("/index.html") ||
    url.pathname === "/" ||
    url.pathname.endsWith("/");
  // config.js carries the live endpoint settings, so it gets the same
  // network-first treatment as the HTML: cache-first meant a changed
  // config only took effect on the second reload, and the first open
  // after a change ran against the stale settings.
  const isConfig = url.pathname.endsWith("/config.js");
  if (isNav || isConfig) {
    // Network-first so updates appear on first open; fall back to cache offline.
    e.respondWith(
      (async () => {
        try {
          const res = await fetch(e.request);
          if (res && res.ok) {
            // waitUntil keeps the worker alive until the write lands;
            // a floating promise can be dropped when the worker stops.
            e.waitUntil(putInCache(e.request, res.clone()));
          }
          return res;
        } catch (err) {
          // ignoreSearch: a navigation to ./index.html?utm=... or a deep
          // link is not an exact cache key, and resolving respondWith()
          // with undefined is a network error, not the offline shell.
          const cached =
            (await caches.match(e.request, { ignoreSearch: true })) ||
            (isNav ? await caches.match(shellUrl(), { ignoreSearch: true }) : undefined);
          return cached || offlineResponse();
        }
      })()
    );
    return;
  }
  e.respondWith(
    (async () => {
      const hit = await caches.match(e.request);
      const net = fetch(e.request)
        .then((res) => {
          if (res && res.ok) {
            e.waitUntil(putInCache(e.request, res.clone()));
          }
          return res;
        })
        .catch(() => hit || offlineResponse());
      return hit || net;
    })()
  );
});
