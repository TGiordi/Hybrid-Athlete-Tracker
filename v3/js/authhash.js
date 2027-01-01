// Link de un mail de HAT (confirmar la cuenta o cambiar la contraseña): se guarda antes de que lo use la página,
// para poder ofrecer abrirlo en la app de Android.
window.__authHash = /access_token=/.test(location.hash) ? location.hash : '';
