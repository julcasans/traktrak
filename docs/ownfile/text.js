// The messages of the package, by code. An app can replace any of them with `messages`.
const TEXTS = {
  en: {
    unreachable: '{name} could not be reached. Check your connection.',
    access_rejected: '{name} rejected the access. Disconnect and connect again.',
    busy: '{name} is busy. Try again in a moment.',
    quota_full: 'Your {name} is full.',
    provider_error: '{name} error {status}',
    read_failed: '{name} could not read {file}: {reason}',
    write_failed: '{name} could not save {file}: {reason}',
    no_version: '{name} did not say which version of the file it has.',
    invalid_version: 'Refusing to write without a valid version of the file.',
    invalid_json: '{file} in your {name} is not valid JSON. Fix it or restore an earlier version there.',
    conflict: 'Could not save: the file kept changing ({n} attempts). Try again.',
    not_connected: 'This browser is not connected to your storage. Connect it.',
    connection_lost: 'This browser is no longer connected to {name}. Connect it again.',
    renew_offline: 'Could not renew access to {name}. Check your connection.',
    not_configured: 'Signing in to {name} is not set up on this server.',
    renew_unreachable: '{name} could not be reached to renew access. Try again in a moment.',
    renew_failed: 'Could not renew access to {name} (error {status}).',
    sign_in_timeout: 'The sign-in took too long. Try again.',
    history_google: 'In Google Drive, right-click the file, choose File information, then Manage versions.',
    history_onedrive: 'In OneDrive, right-click the file and choose Version history.',
    history_dropbox: 'In Dropbox, open the file\'s menu and choose Version history.',
  },
  es: {
    unreachable: 'No se pudo contactar con {name}. Comprueba tu conexión.',
    access_rejected: '{name} rechazó el acceso. Desconecta y vuelve a conectar.',
    busy: '{name} está ocupado. Inténtalo de nuevo en un momento.',
    quota_full: 'Tu {name} está lleno.',
    provider_error: 'Error {status} de {name}',
    read_failed: '{name} no pudo leer {file}: {reason}',
    write_failed: '{name} no pudo guardar {file}: {reason}',
    no_version: '{name} no indicó qué versión del archivo tiene.',
    invalid_version: 'No se escribe sin una versión válida del archivo.',
    invalid_json: '{file} en tu {name} no es un JSON válido. Corrígelo o restaura allí una versión anterior.',
    conflict: 'No se pudo guardar: el archivo no dejaba de cambiar ({n} intentos). Inténtalo de nuevo.',
    not_connected: 'Este navegador no está conectado a tu almacenamiento. Conéctalo.',
    connection_lost: 'Este navegador ya no está conectado a {name}. Vuelve a conectarlo.',
    renew_offline: 'No se pudo renovar el acceso a {name}. Comprueba tu conexión.',
    not_configured: 'El inicio de sesión en {name} no está configurado en este servidor.',
    renew_unreachable: 'No se pudo contactar con {name} para renovar el acceso. Inténtalo de nuevo en un momento.',
    renew_failed: 'No se pudo renovar el acceso a {name} (error {status}).',
    sign_in_timeout: 'El inicio de sesión tardó demasiado. Inténtalo de nuevo.',
    history_google: 'En Google Drive, haz clic derecho en el archivo, elige Información del archivo y luego Gestionar versiones.',
    history_onedrive: 'En OneDrive, haz clic derecho en el archivo y elige Historial de versiones.',
    history_dropbox: 'En Dropbox, abre el menú del archivo y elige Historial de versiones.',
  },
};
export const LANGUAGES = Object.keys(TEXTS);
export const textsOf = (language) => TEXTS[language];

// One pass, so braces in a provider's own message are never taken for a placeholder.
export const fill = (text, params = {}) => text.replace(/\{(\w+)\}/g, (all, key) => params[key] ?? all);

// `language` is a code or a function that returns one, read each time a message is made.
// `messages` maps a code to a text with placeholders, or to a function of the parameters.
export function createText({ language, messages }) {
  const current = () => String((typeof language === 'function' ? language() : language) ?? 'en');
  const text = (code, params = {}) => {
    const own = Object.hasOwn(messages, code) ? messages[code] : undefined;
    if (typeof own === 'function') return String(own(params));
    const base = current().toLowerCase().split('-')[0];
    const known = Object.hasOwn(TEXTS, base) ? TEXTS[base] : TEXTS.en;
    return fill(own ?? known[code], params);
  };
  return Object.assign(text, { language: current });
}
