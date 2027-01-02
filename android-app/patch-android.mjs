// Ajusta el proyecto android/ que genera Capacitor:
// permisos, ícono de los avisos, número de versión y firma fija (para que cada APK nuevo se instale encima del anterior).
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, 'android', 'app');
const build = Number(process.env.BUILD_NUMBER || 1);

// 1. Permisos
const manifestPath = join(app, 'src', 'main', 'AndroidManifest.xml');
let manifest = readFileSync(manifestPath, 'utf8');
const perms = [
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-permission android:name="android.permission.VIBRATE" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.USE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />',
];
const missing = perms.filter((p) => !manifest.includes(p.match(/name="([^"]+)"/)[1] + '"'));
manifest = manifest.replace(/(\s*)<application/, (m, ws) => `${ws}${missing.join(ws)}${ws}<application`);
writeFileSync(manifestPath, manifest);

// 2. Ícono chico de los avisos (la pesa de HAT, en blanco como pide Android)
const drawable = join(app, 'src', 'main', 'res', 'drawable');
mkdirSync(drawable, { recursive: true });
const rect = (x, y, w, h, r) => `M${x + r},${y} h${w - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - 2 * r} a${r},${r} 0 0 1 -${r},${r} h-${w - 2 * r} a${r},${r} 0 0 1 -${r},-${r} v-${h - 2 * r} a${r},${r} 0 0 1 ${r},-${r} z`;
const parts = [[15, 47.5, 8, 5, 1.5], [77, 47.5, 8, 5, 1.5], [22, 22, 12, 56, 4], [66, 22, 12, 56, 4], [34, 37, 5, 26, 1.5], [61, 37, 5, 26, 1.5], [39, 47, 22, 6, 1]];
writeFileSync(join(drawable, 'ic_stat_hat.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="100" android:viewportHeight="100">
  <path android:fillColor="#FFFFFFFF" android:pathData="${parts.map((p) => rect(...p)).join(' ')}" />
</vector>
`);

// 1b. Alarma nativa de HAT (fin de descanso con el celular bloqueado)
const javaDir = join(app, 'src', 'main', 'java', 'io', 'github', 'tgiordi', 'hat');
for (const f of ['HatAlarmPlugin.java', 'HatAlarmReceiver.java', 'HatReminderReceiver.java', 'HatTrackService.java', 'HatTrackPlugin.java']) copyFileSync(join(here, 'native', f), join(javaDir, f));
const mainPath = join(javaDir, 'MainActivity.java');
let mainJava = readFileSync(mainPath, 'utf8');
if (!mainJava.includes('HatAlarmPlugin')) {
  if (!mainJava.includes('super.onCreate(savedInstanceState);')) throw new Error('No encontré onCreate en MainActivity');
  mainJava = mainJava.replace('super.onCreate(savedInstanceState);', 'registerPlugin(HatAlarmPlugin.class);\n        super.onCreate(savedInstanceState);');
  writeFileSync(mainPath, mainJava);
}
if (!mainJava.includes('HatTrackPlugin')) {
  mainJava = mainJava.replace('registerPlugin(HatAlarmPlugin.class);', 'registerPlugin(HatAlarmPlugin.class);\n        registerPlugin(HatTrackPlugin.class);');
  writeFileSync(mainPath, mainJava);
}
manifest = readFileSync(manifestPath, 'utf8');
if (!manifest.includes('HatAlarmReceiver')) {
  manifest = manifest.replace('</application>', '    <receiver android:name=".HatAlarmReceiver" android:exported="false" />\n    </application>');
  writeFileSync(manifestPath, manifest);
}
// Grabación del recorrido: servicio propio en primer plano que guarda los puntos aunque la app se cierre.
if (!manifest.includes('HatTrackService')) {
  manifest = manifest.replace('</application>', '    <service android:name=".HatTrackService" android:exported="false" android:foregroundServiceType="location" />\n    </application>');
  writeFileSync(manifestPath, manifest);
}
// Avisos del día: se reprograman solos al reiniciar el celular o al actualizar la app.
if (!manifest.includes('HatReminderReceiver')) {
  manifest = manifest.replace('</application>', `    <receiver android:name=".HatReminderReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>`);
  writeFileSync(manifestPath, manifest);
}
// Links hat:// (volver del mail de cambio de contraseña, tocar un aviso): abren la app.
if (!manifest.includes('android:scheme="hat"')) {
  manifest = manifest.replace(/(<activity[^>]*MainActivity[\s\S]*?)(<\/activity>)/, (m, a, end) => `${a}    <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="hat" />
            </intent-filter>
        ${end}`);
  if (!manifest.includes('android:scheme="hat"')) throw new Error('No pude agregar los links hat:// a MainActivity');
  writeFileSync(manifestPath, manifest);
}

// 2a. Sonido propio del fin de descanso (lo usa el canal de avisos de HAT)
const raw = join(app, 'src', 'main', 'res', 'raw');
mkdirSync(raw, { recursive: true });
copyFileSync(join(here, 'sounds', 'hat_fin.wav'), join(raw, 'hat_fin.wav'));

// 2b. Nombre del canal de la notificación del recorrido (se ve al mantenerla apretada)
const stringsPath = join(app, 'src', 'main', 'res', 'values', 'strings.xml');
let strings = readFileSync(stringsPath, 'utf8');
if (!strings.includes('capacitor_background_geolocation_notification_channel_name')) {
  strings = strings.replace('</resources>', '    <string name="capacitor_background_geolocation_notification_channel_name">Recorrido en curso</string>\n    <string name="capacitor_background_geolocation_notification_icon">drawable/ic_stat_hat</string>\n</resources>');
  writeFileSync(stringsPath, strings);
}

// 3. Versión y firma
const groovy = join(app, 'build.gradle');
const kts = join(app, 'build.gradle.kts');
const isKts = !existsSync(groovy) && existsSync(kts);
const gradlePath = isKts ? kts : groovy;
let gradle = readFileSync(gradlePath, 'utf8');
const versionName = `3.0.${build}`;
// Las advertencias de lint no frenan la compilación del APK.
if (!/lint\s*\{/.test(gradle)) gradle = gradle.replace(/android\s*\{/, (m) => `${m}\n    lint {\n        abortOnError false\n        checkReleaseBuilds false\n    }`);
if (isKts) {
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, `versionCode = ${build}`).replace(/versionName\s*=\s*"[^"]*"/, `versionName = "${versionName}"`);
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${build}`).replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
}

const keystore = process.env.KEYSTORE_FILE;
const pass = process.env.KEYSTORE_PASSWORD;
if (keystore && pass) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const config = isKts
    ? `signingConfigs {\n        create("hat") {\n            storeFile = file("${esc(keystore)}")\n            storePassword = "${esc(pass)}"\n            keyAlias = "hat"\n            keyPassword = "${esc(pass)}"\n        }\n    }\n    buildTypes {`
    : `signingConfigs {\n        hat {\n            storeFile file("${esc(keystore)}")\n            storePassword "${esc(pass)}"\n            keyAlias "hat"\n            keyPassword "${esc(pass)}"\n        }\n    }\n    buildTypes {`;
  if (!/buildTypes\s*\{/.test(gradle)) throw new Error('No encontré buildTypes en build.gradle');
  gradle = gradle.replace(/buildTypes\s*\{/, config);
  gradle = gradle.replace(/minifyEnabled true/, 'minifyEnabled false');
  gradle = gradle.replace(/release\s*\{/, isKts ? 'getByName("release") {\n            signingConfig = signingConfigs.getByName("hat")' : 'release {\n            signingConfig signingConfigs.hat');
  console.log('Firma fija configurada');
} else {
  console.log('Sin clave de firma: el APK sale con la firma de depuración');
}
writeFileSync(gradlePath, gradle);
console.log(`Versión ${versionName} (${build})`);
