// Mapa de los recorridos: calles de OpenStreetMap (estilo de CARTO) con el camino dibujado encima.
// Leaflet se carga recién cuando hace falta un mapa. Sin conexión se ve igual el camino, sin las calles.
import { resolved } from './theme.js';
import { haversine } from './activity.js';

const LEAFLET_JS = new URL('./lib/leaflet-1.9.4.js', import.meta.url).href;
const LEAFLET_CSS = new URL('../css/leaflet-1.9.4.css', import.meta.url).href;
export const ATTRIBUTION = '© OpenStreetMap · © CARTO';
const ATTR_HTML = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';

// Calles claras o oscuras según el tema; "voyager" tiene más color (para la imagen para compartir).
export function tileUrl(style = resolved() === 'oscuro' ? 'dark_all' : 'light_all') {
  return `https://{s}.basemaps.cartocdn.com/${style === 'voyager' ? 'rastertiles/voyager' : style}/{z}/{x}/{y}{r}.png`;
}
const SUBS = ['a', 'b', 'c', 'd'];
export const tileSrc = (style, z, x, y, retina = true) => tileUrl(style).replace('{s}', SUBS[(x + y) % 4]).replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{r}', retina ? '@2x' : '');

let loading = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = LEAFLET_CSS;
      document.head.appendChild(link);
    }
    const s = document.createElement('script');
    s.src = LEAFLET_JS;
    s.onload = () => (window.L ? resolve(window.L) : reject(new Error('Sin mapa')));
    s.onerror = () => { loading = null; reject(new Error('No se pudo cargar el mapa.')); };
    document.head.appendChild(s);
  });
  return loading;
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Dibuja un recorrido en el elemento. interactive: se puede mover y hacer zoom.
// follow: mientras se graba, se acomoda solo para mostrar todo el camino.
export async function routeMap(el, points, { interactive = true, follow = false } = {}) {
  const L = await loadLeaflet();
  if (!el.isConnected) return null;
  el.classList.add('map');
  const map = L.map(el, {
    zoomControl: interactive, dragging: interactive, touchZoom: interactive, scrollWheelZoom: false,
    doubleClickZoom: interactive, boxZoom: false, keyboard: interactive, tap: false, attributionControl: true,
  });
  map.attributionControl.setPrefix(false);
  L.tileLayer(tileUrl(), { subdomains: SUBS, attribution: ATTR_HTML, maxZoom: 19, detectRetina: true, crossOrigin: true }).addTo(map);
  const color = css('--route') || css('--primary') || '#1F3A5F';
  const casing = L.polyline([], { color: css('--map-casing') || '#ffffff', weight: 8, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);
  const line = L.polyline([], { color, weight: 4.5, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);
  const dot = (cls) => L.circleMarker([0, 0], { radius: 7, weight: 3, color: '#fff', fillOpacity: 1, fillColor: cls === 'start' ? css('--green') || '#2F5D46' : css('--warm') || '#7A5638', interactive: false });
  const start = dot('start');
  const end = dot('end');
  let userMoved = false;
  map.on('dragstart zoomstart', (e) => { if (e.hard !== false && e.originalEvent) userMoved = true; });

  function update(pts) {
    const ll = (pts || []).map((p) => [p[0], p[1]]);
    casing.setLatLngs(ll);
    line.setLatLngs(ll);
    if (!ll.length) { map.setView([-34.6037, -58.3816], 11); return; }
    start.setLatLng(ll[0]).addTo(map);
    if (ll.length > 1) end.setLatLng(ll[ll.length - 1]).addTo(map);
    if (follow && userMoved) return;
    if (ll.length === 1) map.setView(ll[0], 16);
    else map.fitBounds(line.getBounds(), { padding: [26, 26], maxZoom: 17, animate: false });
  }
  update(points);
  // El contenedor puede cambiar de tamaño al terminar de armarse la pantalla.
  setTimeout(() => { map.invalidateSize(); if (!userMoved) update(points); }, 60);
  return { map, update, recenter() { userMoved = false; }, destroy() { map.remove(); } };
}

// ---------- Números del recorrido ----------

// Velocidad máxima sostenida: la mejor velocidad en tramos de al menos 200 m y 20 s seguidos.
// Los cortes de señal (más de 10 s sin punto) y los saltos del GPS (más de 70 km/h entre dos puntos)
// cortan el tramo, así un salto no se cuenta como velocidad.
export function maxSpeedKmh(points) {
  if (!points || points.length < 3) return 0;
  let best = 0;
  let win = []; // índices del tramo actual
  let dist = 0;
  for (let i = 1; i < points.length; i += 1) {
    const d = haversine(points[i - 1], points[i]);
    const dt = (points[i][2] - points[i - 1][2]) / 1000;
    if (dt <= 0 || dt > 10 || (d / dt) * 3.6 > 70) { win = []; dist = 0; continue; }
    if (!win.length) win.push(i - 1);
    win.push(i);
    dist += d;
    // Achica el tramo desde el principio mientras siga teniendo 200 m.
    while (win.length > 2) {
      const first = haversine(points[win[0]], points[win[1]]);
      if (dist - first < 200) break;
      dist -= first;
      win.shift();
    }
    const t = (points[win[win.length - 1]][2] - points[win[0]][2]) / 1000;
    if (dist >= 200 && t >= 20) best = Math.max(best, (dist / t) * 3.6);
  }
  return best;
}

// Proyección de Web Mercator (la de los mapas) para dibujar tiles en un canvas.
export function project(lat, lng, z) {
  const s = 256 * 2 ** z;
  const x = ((lng + 180) / 360) * s;
  const r = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + r) / (1 - r)) / (4 * Math.PI)) * s;
  return [x, y];
}

// Zoom más grande con el que el recorrido entra en un cuadro de w×h píxeles.
export function fitZoom(points, w, h, maxZ = 17) {
  for (let z = maxZ; z >= 2; z -= 1) {
    const xy = points.map((p) => project(p[0], p[1], z));
    const xs = xy.map((p) => p[0]); const ys = xy.map((p) => p[1]);
    if (Math.max(...xs) - Math.min(...xs) <= w && Math.max(...ys) - Math.min(...ys) <= h) return z;
  }
  return 2;
}
