// Pantalla de inicio y formulario de ingreso, registro y cambio de contraseña.
import { supabase, APP_URL } from './config.js';
import { reducedMotion, authErrorMessage, toast } from './ui.js';

const SUBTITLE = 'La plataforma de alto rendimiento para quienes dominan el gimnasio y el campo de juego.';
let typeTimer = null;

// ---------- Texto que se escribe solo ----------
export function startTypewriter() {
  const el = document.getElementById('typed');
  const full = document.getElementById('typed-full');
  if (!el) return;
  full.textContent = SUBTITLE;
  clearTimeout(typeTimer);
  if (reducedMotion()) { el.textContent = SUBTITLE; return; }
  el.textContent = '';
  let i = 0;
  const step = () => {
    i += 1;
    el.textContent = SUBTITLE.slice(0, i);
    if (i < SUBTITLE.length) typeTimer = setTimeout(step, 40);
  };
  typeTimer = setTimeout(step, 900);
}

// ---------- Formulario ----------
// Modos: ingresar | crear | recuperar | nueva (después del mail de cambio de contraseña)
let mode = 'ingresar';
const $ = (id) => document.getElementById(id);

const TEXTS = {
  ingresar: { title: 'Bienvenido, atleta', submit: 'Ingresar', switch: 'Crear cuenta', pass: true, email: true, forgot: true, autocomplete: 'current-password' },
  crear: { title: 'Creá tu cuenta', submit: 'Crear cuenta', switch: 'Ya tengo cuenta', pass: true, confirm: true, email: true, forgot: false, autocomplete: 'new-password' },
  recuperar: { title: 'Cambiar contraseña', submit: 'Mandarme el link', switch: 'Volver a ingresar', pass: false, email: true, forgot: false },
  nueva: { title: 'Elegí tu nueva contraseña', submit: 'Guardar contraseña', switch: '', pass: true, confirm: true, email: false, forgot: false, autocomplete: 'new-password' }
};

function setMode(next) {
  mode = next;
  const t = TEXTS[mode];
  $('auth-title').textContent = t.title;
  $('auth-submit').textContent = t.submit;
  $('auth-switch').textContent = t.switch;
  $('auth-switch').hidden = !t.switch;
  $('auth-pass-field').hidden = !t.pass;
  $('auth-pass2-field').hidden = !t.confirm;
  $('auth-pass2').value = '';
  $('auth-email-field').hidden = !t.email;
  $('auth-forgot').hidden = !t.forgot;
  if (t.autocomplete) $('auth-pass').setAttribute('autocomplete', t.autocomplete);
  showMessage('');
}

function showMessage(text, kind = 'error') {
  const box = $('auth-msg');
  box.textContent = text;
  box.className = `notice ${kind === 'ok' ? 'notice-ok' : 'notice-error'}`;
  box.hidden = !text;
}

export function openAuth(nextMode = 'ingresar') {
  setMode(nextMode);
  $('auth').hidden = false;
  setTimeout(() => (TEXTS[nextMode].email ? $('auth-email') : $('auth-pass')).focus(), 50);
}

export function closeAuth() {
  $('auth').hidden = true;
  $('auth-pass').value = '';
}

async function submit(event) {
  event.preventDefault();
  const email = $('auth-email').value.trim();
  const password = $('auth-pass').value;
  const btn = $('auth-submit');
  const needsEmail = TEXTS[mode].email;
  const needsPass = TEXTS[mode].pass;
  if (needsEmail && !/^\S+@\S+\.\S+$/.test(email)) return showMessage('Escribí un email válido.');
  if (needsPass && password.length < 8) return showMessage('La contraseña tiene que tener al menos 8 caracteres.');
  if (TEXTS[mode].confirm && $('auth-pass2').value !== password) { $('auth-pass2').focus(); return showMessage('Las contraseñas no coinciden. Escribí la misma en los dos campos.'); }

  btn.disabled = true;
  const label = btn.textContent;
  btn.textContent = 'Un momento...';
  try {
    if (mode === 'ingresar') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      closeAuth();
    } else if (mode === 'crear') {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: APP_URL } });
      if (error) throw error;
      if (data.session) closeAuth();
      else if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        // Ese mail ya tiene cuenta: el servidor no manda ningún correo, así que lo llevamos a ingresar.
        setMode('ingresar');
        $('auth-pass').value = '';
        showMessage('Ese email ya tiene una cuenta en HAT. Ingresá con tu contraseña. Si no te la acordás, tocá "¿Olvidaste tu contraseña?" y te mandamos un link para cambiarla.', 'ok');
      } else showMessage('Te mandamos un mail para confirmar la cuenta. Puede tardar unos minutos: revisá también Spam o Promociones. Después ya podés ingresar.', 'ok');
    } else if (mode === 'recuperar') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: APP_URL });
      if (error) throw error;
      showMessage('Si el email tiene una cuenta, te llega un link para cambiar la contraseña. Puede tardar unos minutos: revisá también Spam o Promociones.', 'ok');
    } else if (mode === 'nueva') {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      closeAuth();
      toast('Contraseña actualizada.');
    }
  } catch (error) {
    showMessage(authErrorMessage(error));
  } finally {
    btn.disabled = false;
    btn.textContent = TEXTS[mode]?.submit || label; // si cambió de modo (por ejemplo, a Ingresar), el botón dice lo nuevo
  }
}

export function initLanding() {
  document.querySelectorAll('[data-open-auth]').forEach((b) => b.addEventListener('click', () => openAuth('ingresar')));
  $('auth-form').addEventListener('submit', submit);
  $('auth-switch').addEventListener('click', () => setMode(mode === 'ingresar' ? 'crear' : 'ingresar'));
  $('auth-forgot').addEventListener('click', () => setMode('recuperar'));
  $('auth-close').addEventListener('click', closeAuth);
  $('auth').addEventListener('click', (e) => { if (e.target.id === 'auth' && mode !== 'nueva') closeAuth(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('auth').hidden && mode !== 'nueva') closeAuth(); });
  $('auth-eye').addEventListener('click', () => {
    const input = $('auth-pass');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('auth-pass2').type = input.type; // el ojo muestra las dos, para compararlas
    $('auth-eye').setAttribute('aria-pressed', String(show));
    $('auth-eye').setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
  });
}
