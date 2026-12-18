// Pestaña Herramientas.
import { supabase, LEGACY_URL } from '../config.js';
import { esc, CHEV, toast } from '../ui.js';
import { getThemeSetting, setThemeSetting } from '../theme.js';
import { canInstall, promptInstall } from '../install.js';

const ICO_TIMER = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"></circle><path d="M12 13.5V9.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.5-1.5"></path></svg>';
const ICO_DOWNLOAD = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"></path></svg>';

const row = ({ title, hint = '', href = '', action = '', danger = false }) => {
  const inner = `<span><span class="title">${esc(title)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ''}</span>${CHEV}`;
  const cls = `row-link${danger ? ' danger' : ''}`;
  return `<li>${href ? `<a class="${cls}" href="${esc(href)}">${inner}</a>` : `<button class="${cls}" type="button" data-action="${esc(action)}">${inner}</button>`}</li>`;
};

const legacy = (hash = '') => `${LEGACY_URL}${hash}`;

export async function renderHerramientas(root, { user }) {
  const theme = getThemeSetting();
  const themes = [['claro', 'Claro'], ['oscuro', 'Oscuro'], ['auto', 'Automático']];

  root.innerHTML = `
    <div class="view-header"><h1 class="h1">Herramientas</h1></div>

    <section class="ai-credits section" aria-labelledby="ai-title">
      <div class="bubble"><strong id="ai-count">…</strong><span>créditos</span></div>
      <div style="display: flex; flex-direction: column; gap: 3px">
        <h2 id="ai-title">Créditos de IA</h2>
        <span class="small">Cada mensaje al coach o rutina generada usa 1 crédito.</span>
        <span class="small muted">${esc(user?.email || '')}</span>
      </div>
    </section>

    <section class="quick section" aria-label="Accesos rápidos">
      <a class="q-primary" href="#/cronometro">${ICO_TIMER}<strong>Cronómetro</strong><span>Cuenta regresiva o libre</span></a>
      <a class="q-card" href="${legacy()}">${ICO_DOWNLOAD}<strong>Reporte PDF</strong><span class="muted">Del período que elijas</span></a>
    </section>

    <section class="section">
      <h2 class="h2">Tu rutina</h2>
      <ul class="list card">
        ${row({ title: 'Editar la rutina de hoy', hint: 'Por ahora, en la versión anterior', href: legacy() })}
        ${row({ title: 'Rutinas guardadas', hint: 'Cargá una rutina anterior', href: legacy() })}
      </ul>
    </section>

    <section class="section">
      <h2 class="h2">Registro</h2>
      <ul class="list card">
        ${row({ title: 'Historial de sesiones', hint: 'Ver, editar o borrar sesiones', href: legacy() })}
        ${row({ title: 'Descargar reporte PDF', hint: 'Por ahora, en la versión anterior', href: legacy() })}
      </ul>
    </section>

    <section class="section">
      <h2 class="h2" id="tema-title">Apariencia</h2>
      <div class="segmented" role="radiogroup" aria-labelledby="tema-title">
        ${themes.map(([value, label]) => `<button type="button" role="radio" data-theme-value="${value}" aria-checked="${value === theme}">${label}</button>`).join('')}
      </div>
    </section>

    <section class="section">
      <h2 class="h2">App</h2>
      <ul class="list card">
        ${canInstall() ? row({ title: 'Instalar en el celular', hint: 'Abrila como una app, sin navegador', action: 'install' }) : ''}
        ${row({ title: 'Ir a la versión anterior', hint: 'Para lo que todavía no está en esta versión', href: legacy() })}
        ${row({ title: 'Cerrar sesión', hint: 'Salir de esta cuenta en este celular', action: 'logout' })}
      </ul>
    </section>

    <section class="section" aria-labelledby="creditos-title">
      <h2 class="h2" id="creditos-title">Créditos y agradecimientos</h2>
      <div class="card credits">
        <p><strong>Ilustraciones de ejercicios:</strong> Everkinetic, con licencia <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.es" target="_blank" rel="noopener">CC BY-SA 4.0</a>. Les adaptamos los colores para que combinen con la app.</p>
        <p><strong>Datos de ejercicios:</strong> Free Exercise DB, de dominio público.</p>
        <p><strong>Tipografía:</strong> Montserrat, con licencia SIL Open Font.</p>
        <p><strong>Hecha con:</strong> Supabase, Chart.js, SortableJS y html2pdf.js.</p>
        <p class="thanks">Gracias a Everkinetic y a todas las personas que comparten su trabajo de forma libre. Por ellas cada ejercicio de HAT tiene su guía ilustrada.</p>
      </div>
    </section>
  `;

  root.querySelectorAll('[data-theme-value]').forEach((btn) => btn.addEventListener('click', () => {
    setThemeSetting(btn.dataset.themeValue);
    root.querySelectorAll('[data-theme-value]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
  }));

  root.querySelector('[data-action="logout"]')?.addEventListener('click', async () => {
    const { error } = await supabase.auth.signOut();
    if (error) toast('No se pudo cerrar la sesión. Probá de nuevo.');
  });
  root.querySelector('[data-action="install"]')?.addEventListener('click', promptInstall);

  // Créditos de IA
  const countEl = root.querySelector('#ai-count');
  const { data, error } = await supabase.from('profiles').select('ai_credits, has_infinite_credits').eq('id', user.id).maybeSingle();
  if (error || !data) { countEl.textContent = '–'; return; }
  countEl.textContent = data.has_infinite_credits ? '∞' : String(data.ai_credits ?? 0);
}
