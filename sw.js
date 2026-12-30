const CACHE_NAME = "rakshak-v4";

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./audit.html",
  "./manifest.json",
  "./css/style.css",
  "./js/engine.js",
  "./js/ui.js",
  "./js/audit.js",
  "./data/campus.geojson",
  "./data/config.json",
  "./data/raw_points.sample.geojson",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://cdn.jsdelivr.net/npm/@turf/turf@7.2.0/turf.min.js",
];

function isTileRequest(url) {
  return (
    url.hostname === "tile.openstreetmap.org" ||
    url.hostname.endsWith(".tile.openstreetmap.org")
  );
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.allSettled(
        PRECACHE_URLS.map(function (url) {
          return cache.add(url).catch(function (err) {
            console.warn("Precache skipped:", url, err);
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (key) {
            return key !== CACHE_NAME;
          })
          .map(function (key) {
            return caches.delete(key);
          })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }

  // Only handle HTTP(S) requests; never cache OpenStreetMap tiles.
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }
  if (isTileRequest(url)) {
    return;
  }

  // Network first, falling back to cache so updates still appear.
  event.respondWith(
    fetch(request)
      .then(function (response) {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(request, copy);
          });
          return response;
        }

        // Non-OK response (e.g. 404/500): prefer cached copy if we have one.
        return caches.match(request).then(function (cached) {
          return cached || response;
        });
      })
      .catch(function () {
        return caches.match(request).then(function (cached) {
          if (cached) {
            return cached;
          }
          if (request.mode === "navigate") {
            return caches.match("./index.html").then(function (fallback) {
              return fallback || caches.match("./");
            });
          }
          return new Response("Offline", {
            status: 503,
            statusText: "Offline",
            headers: { "Content-Type": "text/plain" },
          });
        });
      })
  );
});
