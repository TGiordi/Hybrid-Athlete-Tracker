// Utilidades de interfaz compartidas.

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Escapa texto para insertarlo en HTML (nombres de rutinas, mensajes de error, etc.).
export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
export function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

// Confirmación grande y breve en el centro (por ejemplo, al guardar una serie).
let flashTimer = null;
export function flash(message) {
  let el = document.getElementById('flash');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash';
    el.className = 'flash';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.innerHTML = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg><span>${message}</span>`;
  el.classList.remove('show');
  void el.offsetWidth; // reinicia la animación si se guardan dos seguidas
  el.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove('show'), 1100);
}

// Flecha ">" de las filas de lista.
export const CHEV = '<svg class="ico chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"></path></svg>';

// Traduce los errores más comunes de Supabase Auth a mensajes claros.
export function authErrorMessage(error) {
  const msg = (error && (error.message || error.error_description)) || '';
  if (/Invalid login credentials/i.test(msg)) return 'El email o la contraseña no coinciden.';
  if (/Email not confirmed/i.test(msg)) return 'Todavía no confirmaste tu email. Revisá tu casilla.';
  if (/User already registered/i.test(msg)) return 'Ya hay una cuenta con ese email. Probá ingresar.';
  if (/Password should be at least/i.test(msg)) return 'La contraseña tiene que tener al menos 8 caracteres.';
  if (/rate limit|too many/i.test(msg)) return 'Hubo demasiados intentos. Esperá un minuto y probá de nuevo.';
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return 'No hay conexión. Revisá internet y probá de nuevo.';
  return msg || 'Algo salió mal. Probá de nuevo.';
}
