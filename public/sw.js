const CACHE_PREFIX = 'filen-comics-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v1';
const APP_SHELL = '/';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch(APP_SHELL, { cache: 'reload' });
    if (!response.ok) throw new Error('Could not cache app shell');
    await cache.put(APP_SHELL, response.clone());
    await cache.put('/index.html', response.clone());
    for (const asset of ['/manifest.webmanifest', '/icon.svg', '/apple-touch-icon.png']) {
      try {
        const assetResponse = await fetch(asset, { cache: 'reload' });
        if (assetResponse.ok) await cache.put(asset, assetResponse);
      } catch { /* Optional metadata/icon cache. */ }
    }

    // Pre-cache the built JavaScript and CSS referenced by the HTML.
    const html = await response.text();
    const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
      .map(match => match[1])
      .filter(url => url.startsWith('/') && !url.startsWith('//'));
    await Promise.all(assets.map(async url => {
      try {
        const asset = await fetch(url, { cache: 'reload' });
        if (asset.ok) await cache.put(url, asset);
      } catch { /* The HTML shell remains usable; retry assets on next visit. */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(APP_SHELL, fresh.clone());
          await cache.put('/index.html', fresh.clone());
        }
        return fresh;
      } catch {
        return (await caches.match(APP_SHELL)) || (await caches.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh.ok && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/vendor/'))) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, fresh.clone());
      }
      return fresh;
    } catch {
      return cached || Response.error();
    }
  })());
});
