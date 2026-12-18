// Instalación como app (Android y escritorio con Chrome).
let deferred = null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferred = event;
});
window.addEventListener('appinstalled', () => { deferred = null; });

export const canInstall = () => Boolean(deferred);

export async function promptInstall() {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
}
