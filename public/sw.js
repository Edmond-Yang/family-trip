// Kairos 旅遊助手 PWA Service Worker — Offline App-Shell & OS-level Web Push Notifications

const SHELL_CACHE = 'kairos-shell-v1';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/theme-init.js?v=1',
  '/manifest.webmanifest',
  '/icon-192.png?v=12',
  '/favicon-64.png?v=12',
];

function sanitizeSameOriginRelativePath(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  return trimmed;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            fetch(url, { cache: 'reload' }).then((res) => {
              if (res.ok) return cache.put(url, res);
              return undefined;
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('kairos-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // Never intercept or cache authenticated / encrypted API or receipt endpoints
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests: strictly Network-First so new deployments appear immediately when online,
  // while falling back cleanly to cached App Shell when offline on flights/subways.
  if (
    req.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html'
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put('/index.html', copy))
              .catch(() => undefined);
          }
          return res;
        })
        .catch(async () => {
          const cached =
            (await caches.match(req)) ||
            (await caches.match('/index.html')) ||
            (await caches.match('/'));
          if (cached) return cached;
          throw new Error('Offline and no cached App Shell');
        })
    );
    return;
  }

  // Content-hashed Vite bundles (/assets/*): Cache-First for instant load & offline resilience
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(req, copy))
              .catch(() => undefined);
          }
          return res;
        });
      })
    );
    return;
  }

  // Root static PWA assets (icons, manifest, theme-init.js): Network-First with cache fallback
  if (
    /\.(?:js|css|png|svg|ico|webmanifest|woff2?)$/i.test(url.pathname)
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(req, copy))
              .catch(() => undefined);
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached) return cached;
          throw new Error('Offline asset miss');
        })
    );
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Kairos 旅遊助手',
    body: '帳本有新動態，點擊查看',
    url: '/',
    tag: 'family-trip-update',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
          url: sanitizeSameOriginRelativePath(parsed.url),
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icon-192.png?v=12',
        badge: '/favicon-64.png?v=12',
        tag: payload.tag,
        renotify: true,
        data: { url: payload.url },
      }),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            client.postMessage({
              type: 'KAIROS_PUSH_EVENT',
              payload,
            });
          }
        })
        .catch(() => undefined),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  const tag = event.notification.tag || '';
  event.notification.close();
  const targetUrl = sanitizeSameOriginRelativePath(
    event.notification.data && event.notification.data.url
  );

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          client.postMessage({
            type: 'KAIROS_NOTIFICATION_CLICK',
            url: targetUrl,
            tag,
          });
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
