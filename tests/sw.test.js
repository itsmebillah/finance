// Service worker tests. Run with: node --test tests/sw.test.js
// The worker is loaded in a vm with mocked Cache Storage / fetch, so no
// browser or network is needed.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const SW_SOURCE = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
const ORIGIN = "https://itsmebillah.github.io";
const SCOPE = ORIGIN + "/finance/";

function normalizeKey(request) {
  const raw = typeof request === "string" ? request : request.url;
  return new URL(raw, SCOPE + "sw.js").href;
}

function stripSearch(url) {
  const u = new URL(url);
  u.search = "";
  return u.href;
}

// Minimal Cache Storage: cacheName -> Map(url -> {status, body})
function makeCaches({ failAdd = new Set() } = {}) {
  const stores = new Map();

  function storeFor(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  }

  function cacheFor(name) {
    const store = storeFor(name);
    return {
      async add(url) {
        if (failAdd.has(url)) throw new Error("add failed: " + url);
        store.set(normalizeKey(url), { status: 200, body: "cached:" + url });
      },
      // Real addAll is atomic: if any entry fails, none are stored.
      async addAll(urls) {
        for (const url of urls) {
          if (failAdd.has(url)) throw new Error("addAll failed: " + url);
        }
        for (const url of urls) {
          store.set(normalizeKey(url), { status: 200, body: "cached:" + url });
        }
      },
      async put(request, response) {
        store.set(normalizeKey(request), {
          status: response.status,
          body: await response.text(),
        });
      },
      async match(request, options = {}) {
        return matchIn(store, request, options);
      },
    };
  }

  function matchIn(store, request, options = {}) {
    const key = normalizeKey(request);
    for (const [url, entry] of store) {
      const hit = options.ignoreSearch
        ? stripSearch(url) === stripSearch(key)
        : url === key;
      if (hit) return new Response(entry.body, { status: entry.status });
    }
    return undefined;
  }

  return {
    stores,
    async open(name) {
      return cacheFor(name);
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
    async match(request, options = {}) {
      for (const store of stores.values()) {
        const hit = matchIn(store, request, options);
        if (hit) return hit;
      }
      return undefined;
    },
    // Test helper: seed a cache entry without going through the worker.
    seed(cacheName, url, body) {
      storeFor(cacheName).set(normalizeKey(url), { status: 200, body });
    },
  };
}

function loadWorker({ caches, fetchImpl }) {
  const listeners = {};
  const self = {
    location: new URL(SCOPE + "sw.js"),
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    skipWaiting: async () => {
      self.skippedWaiting = true;
    },
    clients: {
      claim: async () => {
        self.claimed = true;
      },
    },
  };
  const context = vm.createContext({
    self,
    caches,
    fetch: fetchImpl,
    URL,
    Response,
    console,
  });
  vm.runInContext(SW_SOURCE, context, { filename: "sw.js" });
  return { listeners, self };
}

function makeEvent(request) {
  const waits = [];
  const event = {
    request,
    waits,
    response: undefined,
    waitUntil(promise) {
      waits.push(Promise.resolve(promise));
    },
    respondWith(promise) {
      event.response = Promise.resolve(promise);
    },
    async settle() {
      await Promise.allSettled(waits);
    },
  };
  return event;
}

function req(url, mode = "cors") {
  return { url: new URL(url, SCOPE).href, method: "GET", mode };
}

const offline = async () => {
  throw new Error("network down");
};

test("activate deletes only this app's old caches, not other apps on the origin", async () => {
  const caches = makeCaches();
  caches.seed("masum-finance-v4", "./index.html", "old shell");
  caches.seed("masum-finance-v5", "./index.html", "new shell");
  caches.seed("portfolio-cache-v1", "/", "another app");
  caches.seed("some-other-app", "/", "another app");
  const { listeners, self } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent();
  listeners.activate(event);
  await event.settle();

  assert.deepEqual((await caches.keys()).sort(), [
    "masum-finance-v5",
    "portfolio-cache-v1",
    "some-other-app",
  ]);
  assert.equal(self.claimed, true);
});

test("offline navigation with a query string falls back to the cached shell", async () => {
  const caches = makeCaches();
  caches.seed("masum-finance-v5", "./index.html", "shell html");
  const { listeners } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent(req("./index.html?utm_source=shortcut", "navigate"));
  listeners.fetch(event);
  const res = await event.response;

  assert.equal(res.status, 200);
  assert.equal(await res.text(), "shell html");
});

test("offline deep-link navigation falls back to the shell, never undefined", async () => {
  const caches = makeCaches();
  caches.seed("masum-finance-v5", "./index.html", "shell html");
  const { listeners } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent(req("./loans", "navigate"));
  listeners.fetch(event);
  const res = await event.response;

  assert.ok(res, "respondWith must not resolve to undefined");
  assert.equal(await res.text(), "shell html");
});

test("config.js is network-first, so a changed config applies on first open", async () => {
  const caches = makeCaches();
  caches.seed("masum-finance-v5", "./config.js", "stale config");
  const { listeners } = loadWorker({
    caches,
    fetchImpl: async () => new Response("fresh config", { status: 200 }),
  });

  const event = makeEvent(req("./config.js"));
  listeners.fetch(event);
  const res = await event.response;
  await event.settle();

  assert.equal(await res.text(), "fresh config");
  const cached = await caches.match(req("./config.js"));
  assert.equal(await cached.text(), "fresh config");
});

test("config.js still opens offline from cache", async () => {
  const caches = makeCaches();
  caches.seed("masum-finance-v5", "./config.js", "cached config");
  const { listeners } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent(req("./config.js"));
  listeners.fetch(event);
  const res = await event.response;

  assert.equal(await res.text(), "cached config");
});

test("install succeeds when an icon fails, as long as the shell page caches", async () => {
  const caches = makeCaches({ failAdd: new Set(["./icon-512.png"]) });
  const { listeners, self } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent();
  listeners.install(event);
  await Promise.all(event.waits);

  assert.equal(self.skippedWaiting, true);
  const shell = await caches.match(req("./index.html"));
  assert.ok(shell, "index.html should be cached");
});

test("install fails when the shell page itself cannot be cached", async () => {
  const caches = makeCaches({ failAdd: new Set(["./index.html"]) });
  const { listeners, self } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent();
  listeners.install(event);

  await assert.rejects(Promise.all(event.waits));
  assert.equal(self.skippedWaiting, undefined);
});

test("offline asset with no cached copy returns 504, never undefined", async () => {
  const caches = makeCaches();
  const { listeners } = loadWorker({ caches, fetchImpl: offline });

  const event = makeEvent(req("./icon-192.png"));
  listeners.fetch(event);
  const res = await event.response;

  assert.ok(res, "respondWith must not resolve to undefined");
  assert.equal(res.status, 504);
});

test("partial (206) responses are returned but never stored in the cache", async () => {
  const caches = makeCaches();
  const { listeners } = loadWorker({
    caches,
    fetchImpl: async () => new Response("partial", { status: 206 }),
  });

  const event = makeEvent(req("./icon-512.png"));
  listeners.fetch(event);
  const res = await event.response;
  await event.settle();

  assert.equal(res.status, 206);
  assert.equal(await caches.match(req("./icon-512.png")), undefined);
});

test("no-store responses are returned but never stored in the cache", async () => {
  const caches = makeCaches();
  const { listeners } = loadWorker({
    caches,
    fetchImpl: async () =>
      new Response("fresh shell", {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }),
  });

  const event = makeEvent(req("./index.html", "navigate"));
  listeners.fetch(event);
  const res = await event.response;
  await event.settle();

  assert.equal(await res.text(), "fresh shell");
  assert.equal(await caches.match(req("./index.html")), undefined);
});

test("cross-origin and non-GET requests are left to the network", async () => {
  const caches = makeCaches();
  const { listeners } = loadWorker({ caches, fetchImpl: offline });

  const api = makeEvent({ url: "https://example.supabase.co/rest/v1/x", method: "GET", mode: "cors" });
  listeners.fetch(api);
  assert.equal(api.response, undefined);

  const post = makeEvent({ url: SCOPE + "index.html", method: "POST", mode: "cors" });
  listeners.fetch(post);
  assert.equal(post.response, undefined);
});
