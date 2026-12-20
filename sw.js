// Service worker: offline app shell + push notifications (tasks vibrate, the morning summary stays silent).
importScripts('config.js');
// Tasks: normal notification with a short vibration (sound/pop-up/lights are set on the phone).
// Morning summary: silent, so it doesn't buzz at 06:30.
self.notifyStyle = (tag) => (String(tag || '').startsWith('summary')
  ? { silent: true }
  : { silent: false, vibrate: [300, 150, 300], requireInteraction: false });

const CACHE = 'today-v23';
const SHELL = ['./', 'index.html', 'app.js', 'store.js', 'logic.js', 'config.js', 'manifest.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/badge.png'];
const CDN_HOSTS = ['www.gstatic.com', 'cdn.jsdelivr.net'];

self.addEventListener('install', (e) => {
  // cache: 'reload' = take fresh files from the server, not the browser's HTTP cache
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // network first, so updates show up right away; cache when offline.
    // 'no-cache' skips the browser's 10-minute HTTP cache from GitHub Pages (it still revalidates cheaply).
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
  } else if (CDN_HOSTS.includes(url.host)) {
    // versioned libraries: cache first
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    })));
  }
});

// ---- push (Firebase Cloud Messaging, data-only messages from notify.js)
const cfg = self.APP_CONFIG;
if (cfg?.firebase?.apiKey && !cfg.firebase.apiKey.startsWith('PASTE')) {
  importScripts(`${self.FIREBASE_SDK}/firebase-app-compat.js`, `${self.FIREBASE_SDK}/firebase-messaging-compat.js`);
  firebase.initializeApp(cfg.firebase);
  firebase.messaging().onBackgroundMessage((p) => {
    const d = p.data || {};
    return self.registration.showNotification(d.title || 'To-do', {
      body: d.body || '', tag: d.tag, ...self.notifyStyle(d.tag), renotify: false,
      icon: 'icons/icon-192.png', badge: 'icons/badge.png', data: { url: './' },
    });
  });
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
