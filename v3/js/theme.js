// Tema claro / oscuro / automático. Se guarda en este celular.
const KEY = 'hat_tema';
const media = window.matchMedia('(prefers-color-scheme: dark)');

function read() {
  try { return localStorage.getItem(KEY) || 'auto'; } catch { return 'auto'; }
}

export function getThemeSetting() { return read(); }

export function resolved(setting = read()) {
  if (setting === 'auto') return media.matches ? 'oscuro' : 'claro';
  return setting;
}

export function applyTheme(setting = read()) {
  const theme = resolved(setting);
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'oscuro' ? '#11151B' : '#F3EEE3';
  document.dispatchEvent(new CustomEvent('hat:theme', { detail: { setting, theme } }));
}

export function setThemeSetting(setting) {
  try { localStorage.setItem(KEY, setting); } catch { /* sin almacenamiento: solo esta vez */ }
  applyTheme(setting);
}

export function toggleTheme() {
  setThemeSetting(resolved() === 'oscuro' ? 'claro' : 'oscuro');
}

media.addEventListener('change', () => { if (read() === 'auto') applyTheme('auto'); });
