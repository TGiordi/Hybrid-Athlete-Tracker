/* =========================================================================
   HAT - Service Worker
   Estrategia:
   - Archivos propios de la app (HTML, JS, CSS, íconos): primero red, y si no
     hay conexión se usa la copia guardada. Así cada cambio que se sube a
     GitHub llega al celular en la próxima apertura, sin quedar pegado a una
     versión vieja.
   - Librerías en vendor/ y fuentes: se guardan al instalar y se renuevan
     igual que el resto de los archivos propios.
   - Supabase y cualquier otra API: no se tocan, siempre van a la red.
   ========================================================================= */

const CACHE_VERSION = 'hat-v3';
const APP_CACHE = `${CACHE_VERSION}-app`;
const CDN_CACHE = `${CACHE_VERSION}-cdn`;

const APP_SHELL = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './tailwind.css',
  './vendor/chart-4.6.3.umd.min.js',
  './vendor/supabase-js-2.120.1.umd.js',
  './vendor/sortable-1.15.7.min.js',
  './vendor/html2pdf-0.10.1.bundle.min.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

// Hosts de librerías con versión fija en la URL: se pueden cachear sin miedo.
const CDN_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// Borra las cachés de versiones anteriores y toma control de las pestañas abiertas.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => !key.startsWith(CACHE_VERSION)).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CDN_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // Las respuestas "opaque" (sin CORS) no se guardan: no se puede saber si fallaron.
  if (response && response.ok && response.type !== 'opaque') cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(request));
  }
  // Todo lo demás (Supabase, YouTube, etc.) sigue de largo sin pasar por la caché.
});
