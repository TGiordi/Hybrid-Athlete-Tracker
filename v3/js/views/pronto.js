// Pantallas que todavía no están en v3: aviso y enlace a la versión anterior.
import { LEGACY_URL } from '../config.js';
import { esc } from '../ui.js';

const TEXTOS = {
  hoy: ['Hoy', 'Tu rutina del día, la entrada en calor y la sesión.'],
  actividad: ['Actividad', 'Recorridos en bici y corriendo, con GPS.'],
  progreso: ['Progreso', 'Tus gráficos por semana, mes o las fechas que elijas.'],
  coach: ['Coach', 'El coach con IA, con cambios solo por hoy o para tu rutina.'],
  cronometro: ['Cronómetro', 'Cuenta regresiva con 3 segundos para ponerte en posición.']
};

export function renderPronto(root, { route }) {
  const [titulo, texto] = TEXTOS[route] || ['HAT', ''];
  root.innerHTML = `
    <div class="view-header"><h1 class="h1">${esc(titulo)}</h1></div>
    <section class="card soon">
      <p style="margin: 0; font-weight: 600">Esta pantalla se está armando.</p>
      <p style="margin: 0" class="muted">${esc(texto)} Mientras tanto, usá la versión anterior: tus datos son los mismos.</p>
      <a class="btn btn-outline" href="${LEGACY_URL}">Abrir la versión anterior</a>
    </section>
  `;
}
