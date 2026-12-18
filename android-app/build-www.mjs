// Arma la carpeta www/ de la app de Android a partir de ../v3 y ../vendor.
// Las rutas que en la web apuntan afuera de /v3 se corrigen para que todo quede adentro del APK.
import { cpSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const www = join(here, 'www');
const WEB = 'https://tgiordi.github.io/Hybrid-Athlete-Tracker/';

rmSync(www, { recursive: true, force: true });
cpSync(join(root, 'v3'), www, { recursive: true });
mkdirSync(join(www, 'vendor'), { recursive: true });
for (const f of ['supabase-js-2.120.1.umd.js', 'html2pdf-0.10.1.bundle.min.js']) {
  cpSync(join(root, 'vendor', f), join(www, 'vendor', f));
}
rmSync(join(www, 'sw.js'), { force: true });

const edits = [
  ['index.html', [['../vendor/', './vendor/'], ['../index.html', `${WEB}index.html`]]],
  ['js/report.js', [["'../../vendor/", "'../vendor/"]]],
  ['js/config.js', [["'../index.html'", `'${WEB}index.html'`]]],
];
for (const [file, pairs] of edits) {
  const path = join(www, file);
  let text = readFileSync(path, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`No encontré "${from}" en ${file}`);
    text = text.split(from).join(to);
  }
  writeFileSync(path, text);
}
if (!existsSync(join(www, 'catalog', 'catalog.json'))) throw new Error('Falta el catálogo de ejercicios');
console.log('www listo');
