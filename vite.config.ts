import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
  version: string;
};

/**
 * Generates an offline-first Service Worker (`dist/sw.js`) at build time
 * that precaches every emitted bundle asset + static PWA icons/manifest,
 * working cleanly both at root and under GitHub Pages subpaths (./).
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

      const swSource = `/* Auto-generated offline service worker for Sea of Cortez */
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_PATHS = ${JSON.stringify(precacheUrls, null, 2)};

function toScopedUrl(relPath) {
  return new URL(relPath, self.registration.scope).href;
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

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(toScopedUrl('./index.html'), copy));
          }
          return resp;
        })
        .catch(() =>
          caches
            .match(toScopedUrl('./index.html'))
            .then((cached) => cached || caches.match(toScopedUrl('./'))),
        ),
    );
    return;
  }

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
