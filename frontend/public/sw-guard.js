/**
 * AquaLoop Service Worker Top-Priority Security Guard
 * Loaded via importScripts() at the very top of sw.js BEFORE Workbox registers
 * precacheAndRoute(), NavigationRoute, or any runtimeCaching handlers.
 *
 * Guarantees across ALL HTTP methods (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, etc.):
 * 1. Requests to /api/* or /auth/v1/* always go straight to the network (NetworkOnly)
 *    and never read from or write to Cache Storage.
 * 2. Requests carrying Authorization or X-Device-Secret headers always go straight
 *    to the network and take priority over every precache, navigation, or font route.
 * 3. Window CACHE_URLS messages cannot force-cache protected paths or headered requests.
 */

function isProtectedRequest(request) {
  const url = new URL(request.url, self.location.origin);
  const isProtectedPath =
    url.pathname.startsWith('/api/') ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/auth/v1/') ||
    url.pathname.includes('/auth/v1/');
  const hasSensitiveHeader =
    request.headers.has('authorization') ||
    request.headers.has('x-device-secret');

  return isProtectedPath || hasSensitiveHeader;
}

self.addEventListener('fetch', (event) => {
  if (isProtectedRequest(event.request)) {
    event.stopImmediatePropagation();
    event.respondWith(fetch(event.request));
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CACHE_URLS' && event.data.payload) {
    const urls = event.data.payload.urlsToCache;
    if (Array.isArray(urls)) {
      const hasProtectedEntry = urls.some((entry) => {
        const req = Array.isArray(entry) ? new Request(entry[0], entry[1]) : new Request(entry);
        return isProtectedRequest(req);
      });
      if (hasProtectedEntry) {
        event.stopImmediatePropagation();
      }
    }
  }
});
