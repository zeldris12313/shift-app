// Service Worker — 個人一體化更期系統（手機本地緩存，弱網／離線秒開防白畫面）
const CACHE_NAME = "shift-app-cache-v20261223-picker-range-debtfix";

const CORE_ASSETS = [
  "./",
  "./index1.html",
  "./calc.html",
  "./dinner.html",
  "./swap.html",
  "./manifest.json",
  "./icon.png"
];

const FIREBASE_SDK_ASSETS = [
  "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Pre-cache local app shell
      await Promise.allSettled(
        CORE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {})
        )
      );
      // Pre-cache immutable Firebase 10.13.0 SDK modules
      await Promise.allSettled(
        FIREBASE_SDK_ASSETS.map((url) =>
          fetch(url, { mode: "cors" })
            .then((res) => (res && res.ok ? cache.put(url, res) : null))
            .catch(() => {})
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("shift-app-cache-") && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Never intercept Firestore / Firebase Auth API requests
  if (
    url.hostname.includes("firestore.googleapis.com") ||
    url.hostname.includes("identitytoolkit.googleapis.com") ||
    url.hostname.includes("securetoken.googleapis.com") ||
    url.hostname.includes("firebaseinstallations.googleapis.com")
  ) {
    return;
  }

  // 1. Versioned Firebase JS SDK on gstatic.com -> Cache-First (instant load on phone)
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const netRes = await fetch(req);
          if (netRes && netRes.ok) cache.put(req, netRes.clone());
          return netRes;
        } catch (e) {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // 2. Same-origin app pages & static assets -> Network-First (2.5s timeout) with Cache fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const isHtml = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
        const timeoutMs = isHtml ? 2500 : 3000;

        try {
          const netRes = await fetchWithTimeout(req, timeoutMs);
          if (netRes && netRes.ok) {
            cache.put(req, netRes.clone());
          }
          return netRes;
        } catch (err) {
          const cached = await cache.match(req, { ignoreSearch: true });
          if (cached) return cached;
          if (isHtml) {
            const fallback = await cache.match("./index1.html");
            if (fallback) return fallback;
          }
          throw err;
        }
      })
    );
  }
});
