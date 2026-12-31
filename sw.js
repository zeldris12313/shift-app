// Service Worker — 個人一體化更期系統（Stale-While-Revalidate 真正手機秒開緩存）
// 雙快取架構：Firebase SDK 永久鎖定不重抓；網頁用「先讀手機緩存秒開、背景靜默更新」
const APP_CACHE = "shift-app-pages-v3";
const SDK_CACHE = "shift-app-sdk-10.13.0";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./index1.html",
  "./calc.html",
  "./dinner.html",
  "./swap.html",
  "./weekly_rota_data.json",
  "./leave_table.html",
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
    Promise.all([
      caches.open(APP_CACHE).then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => {})
          )
        )
      ),
      caches.open(SDK_CACHE).then((cache) =>
        Promise.allSettled(
          FIREBASE_SDK_ASSETS.map(async (url) => {
            const exists = await cache.match(url);
            if (exists) return;
            const res = await fetch(url, { mode: "cors" }).catch(() => null);
            if (res && res.ok) await cache.put(url, res);
          })
        )
      )
    ])
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("shift-app-") && k !== APP_CACHE && k !== SDK_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Network-First for weekly_rota_data.json so colleagues always get latest weekly rota without manual refresh
  if (url.pathname.endsWith("/weekly_rota_data.json") || url.pathname === "/weekly_rota_data.json") {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((netRes) => {
          if (netRes && netRes.ok) {
            const copy = netRes.clone();
            caches.open(APP_CACHE).then((c) => c.put("./weekly_rota_data.json", copy)).catch(() => {});
          }
          return netRes;
        })
        .catch(() => caches.match("./weekly_rota_data.json"))
    );
    return;
  }

  // Never intercept live Firestore / Firebase Auth API or external AI/Holiday APIs
  if (
    url.hostname.includes("firestore.googleapis.com") ||
    url.hostname.includes("identitytoolkit.googleapis.com") ||
    url.hostname.includes("securetoken.googleapis.com") ||
    url.hostname.includes("firebaseinstallations.googleapis.com") ||
    url.hostname.includes("1823.gov.hk") ||
    url.hostname.includes("workers.dev")
  ) {
    return;
  }

  // 1. Versioned Firebase JS SDK -> Permanent Cache-First (0ms instant open)
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(SDK_CACHE).then(async (cache) => {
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

  // 2. Same-origin app pages & static assets
  if (url.origin === self.location.origin) {
    // 強制更新請求 (?force_refresh=...)：直接走網絡並把最新結果寫入乾淨路徑緩存（絕不回傳舊緩存！）
    if (url.searchParams.has("force_refresh")) {
      event.respondWith(
        fetch(req, { cache: "no-store" }).then(async (netRes) => {
          if (netRes && netRes.ok) {
            const cleanUrl = url.origin + url.pathname;
            const cache = await caches.open(APP_CACHE);
            await cache.put(cleanUrl, netRes.clone());
          }
          return netRes;
        })
      );
      return;
    }

    // 平常打開 -> Stale-While-Revalidate (0.01s instant cache open + silent background update)
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const isHtml = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
        const cached = await cache.match(req, { ignoreSearch: true });

        const networkUpdate = fetch(req, { cache: "no-store" })
          .then((netRes) => {
            if (netRes && netRes.ok) {
              cache.put(req, netRes.clone());
            }
            return netRes;
          })
          .catch(() => null);

        if (cached) {
          // 有緩存即刻秒開，更新放背景靜默進行，完全不受醫院弱網影響！
          event.waitUntil(networkUpdate);
          return cached;
        }

        const fresh = await networkUpdate;
        if (fresh) return fresh;
        if (isHtml) {
          const fallback = await cache.match("./index1.html");
          if (fallback) return fallback;
        }
        return Response.error();
      })
    );
  }
});
