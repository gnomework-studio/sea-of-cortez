import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
  version: string;
};

const APP_ID_MARKER = '<meta name="app-id" content="sea-of-cortez">';
const SW_HASH_PLACEHOLDER = '__SEA_OF_CORTEZ_SW_HASH__';

/**
 * Generates an offline-first Service Worker (`dist/sw.js`) at build time
 * that precaches every emitted bundle asset + static PWA icons/manifest,
 * working cleanly both at root and under GitHub Pages subpaths (./).
 *
 * Navigations use cache-first + a 3 s background refresh guarded against
 * redirects and captive portals via the `<meta name="app-id" ...>` marker.
 */
function seaOfCortezOfflinePwaPlugin(): Plugin {
  return {
    name: 'sea-of-cortez-offline-pwa',
    apply: 'build',
    generateBundle(_options, bundle) {
      const staticAssets = [
        './',
        './index.html',
        './manifest.webmanifest',
        './icons/icon-192.png',
        './icons/icon-512.png',
        './icons/icon-maskable-512.png',
      ];
      const emittedAssets = Object.keys(bundle)
        .filter((name) => name !== 'sw.js')
        .map((name) => `./${name}`);

      const precacheUrls = Array.from(new Set([...staticAssets, ...emittedAssets])).sort();
      const hash = createHash('sha256')
        .update(precacheUrls.join('|'))
        .digest('hex')
        .slice(0, 12);
      const cacheName = `sea-of-cortez-${hash}`;

      // Inject the exact SW cache hash into emitted JS chunks so Settings can display it
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && item.code.includes(SW_HASH_PLACEHOLDER)) {
          item.code = item.code.replaceAll(SW_HASH_PLACEHOLDER, hash);
        }
      }

      const swSource = `/* Auto-generated offline service worker for Sea of Cortez */
const CACHE_NAME = ${JSON.stringify(cacheName)};
const CACHE_HASH = ${JSON.stringify(hash)};
const APP_ID_MARKER = ${JSON.stringify(APP_ID_MARKER)};
const NAV_REFRESH_TIMEOUT_MS = 3000;
const PRECACHE_PATHS = ${JSON.stringify(precacheUrls, null, 2)};

function toScopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function fetchValidatedIndex() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAV_REFRESH_TIMEOUT_MS);
  try {
    const resp = await fetch(toScopedUrl('./index.html'), {
      cache: 'no-cache',
      signal: controller.signal,
    });
    if (!resp || !resp.ok || resp.redirected) return null;
    const html = await resp.text();
    if (!html.includes(APP_ID_MARKER)) return null;

    const headers = new Headers(resp.headers);
    if (!headers.has('content-type')) {
      headers.set('content-type', 'text/html; charset=utf-8');
    }
    const cleanResp = new Response(html, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    });
    const cache = await caches.open(CACHE_NAME);
    await cache.put(toScopedUrl('./index.html'), cleanResp.clone());
    return cleanResp;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_PATHS.map(toScopedUrl)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('sea-of-cortez-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'GET_SW_INFO' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ cacheName: CACHE_NAME, hash: CACHE_HASH });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match(toScopedUrl('./index.html'))) ||
          (await cache.match(toScopedUrl('./')));

        if (cached) {
          event.waitUntil(fetchValidatedIndex());
          return cached;
        }

        const fresh = await fetchValidatedIndex();
        if (fresh) return fresh;
        return fetch(req);
      })(),
    );
    return;
  }

  // Hashed /assets/ files and other same-origin static assets stay cache-first
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((resp) => {
        if (resp && resp.ok && resp.type === 'basic') {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      });
    }),
  );
});
`;

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __SW_CACHE_HASH__: JSON.stringify(SW_HASH_PLACEHOLDER),
  },
  plugins: [seaOfCortezOfflinePwaPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
  server: {
    port: 5173,
    host: true,
  },
});
