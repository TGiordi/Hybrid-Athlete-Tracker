/* HAT v3 · Service worker
   Archivos propios: primero red y, sin conexión, la copia guardada.
   Supabase y otros servicios no pasan por la caché. */
const VERSION = 'hat3-v23';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './css/tokens.css',
  './fonts/montserrat-latin-italic.woff2',
  './fonts/montserrat-latin.woff2',
  './icons/apple-touch-icon.png',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './js/activity.js',
  './js/catalog.js',
  './js/config.js',
  './js/data.js',
  './js/gps.js',
  './js/install.js',
  './js/landing.js',
  './js/main.js',
  './js/meals.js',
  './js/reminders.js',
  './js/weight.js',
  './js/map.js',
  './js/lib/leaflet-1.9.4.js',
  './css/leaflet-1.9.4.css',
  './js/applink.js',
  './js/authhash.js',
  './js/nutrition.js',
  './js/shopping.js',
  './js/native.js',
  './js/report-fonts.js',
  './js/report.js',
  './js/session.js',
  './js/sound.js',
  './js/stats.js',
  './js/store.js',
  './js/sync.js',
  './js/theme.js',
  './js/timer.js',
  './js/ui.js',
  './js/views/actividad.js',
  './js/views/coach.js',
  './js/views/comidas.js',
  './js/views/avisos.js',
  './js/views/peso.js',
  './js/views/salida.js',
  './js/views/compartir.js',
  './js/views/compras.js',
  './js/views/cronometro.js',
  './js/views/fin.js',
  './js/views/guia.js',
  './js/views/mealcoach.js',
  './js/views/herramientas.js',
  './js/views/historial.js',
  './js/views/hoy.js',
  './js/views/picker.js',
  './js/views/plancomidas.js',
  './js/views/progreso.js',
  './js/views/recorrido.js',
  './js/views/rutina.js',
  './js/views/sesion.js',
  './js/views/status.js',
  './catalog/catalog.json',
  '../vendor/supabase-js-2.120.1.umd.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hat3-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
      if (request.mode === 'navigate') return cache.match('./index.html');
      throw error;
    }
  })());
});
