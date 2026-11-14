const en = {
  loading: 'Loading…',
  retry: 'Try again',
  welcomeTitle: 'Set up {system}',
  welcomeBody: 'Enter the setup code shown on your server by running "faro enroll". This device will become your first key.',
  joinTitle: 'Add this device',
  joinBody: 'Enter the code shown on a device that is already signed in, or scan its QR code.',
  code: 'Code',
  deviceName: 'Name for this device',
  systemName: 'System name',
  agentName: "Your agent's name",
  createPasskey: 'Create passkey',
  haveCode: 'I have a code for this device',
  backToSignIn: 'Back to sign in',
  signInTitle: 'Welcome back',
  signInBody: 'Use the passkey saved on this device.',
  signIn: 'Sign in with passkey',
  passkeyCancelled: 'The passkey prompt was dismissed. Try again when you are ready.',
  noPasskeySupport: 'This browser does not support passkeys.',
  menu: 'Menu',
  devices: 'Devices',
  settings: 'Settings',
  signOut: 'Sign out',
  close: 'Close',
  thisDevice: 'This device',
  added: 'Added {date}',
  lastUsed: 'last sign-in {date}',
  never: 'never',
  remove: 'Remove',
  confirmRemove: 'Remove "{name}"? It will be signed out everywhere.',
  addDevice: 'Add a device',
  inviteBody: 'Scan this with the new device, or open {origin} there and type the code. It works once and expires in {minutes} minutes.',
  back: 'Back',
  menuDevicesHint: '{count} enrolled',
  menuRootAsk: 'Asks you every time',
  menuRootTrusted: 'Trust is on',
  menuRootPending: '{count} waiting',
  menuSettingsHint: 'Name, language',
  updates: 'Updates',
  updateAvailable: 'Update available',
  updateUpToDate: 'Up to date',
  updateInstalled: 'Installed version',
  updateLatest: 'Newest version',
  updateUnknown: 'Unknown',
  updateCheck: 'Check now',
  updateNow: 'Update now',
  updateConfirm: 'Update now? The system restarts for a minute or two and the conversation reconnects by itself.',
  updating: 'Updating… This takes a few minutes. The page reloads by itself when it is done.',
  updateManual: 'This server was installed before updates from the interface existed. Run this once on the server; after that the button works:',
  updateCheckFailed: 'Could not check for updates: {error}',
  language: 'Language',
  languageAuto: 'Automatic (device language)',
  save: 'Save',
  saved: 'Saved',
  copy: 'Copy',
  copied: 'Copied',
  rootTitle: '{agent} wants to run a command as administrator',
  rootFolder: 'In folder',
  rootMore: '{count} more waiting',
  approve: 'Allow once',
  approveAlways: 'Always allow this exact command',
  deny: 'Deny',
  rootSection: 'Administrator access',
  rootIntro: '{agent} can do anything on this machine as administrator (root). Choose when it has to ask you first.',
  trustAsk: 'Ask me every time',
  trustHour: 'Trust for 1 hour',
  trustAlways: 'Always trust',
  trustAlwaysWarning: 'With "always trust", anything that manages to steer {agent} (a web page, a file, an email) can run commands as root without you seeing them.',
  trustActiveUntil: 'Trusted until {date}',
  rules: 'Always allowed',
  history: 'Recent administrator commands',
  noHistory: 'Nothing yet.',
  decisions: { approved: 'allowed', denied: 'denied', expired: 'no answer', rule: 'always allowed', trusted: 'trusted' },
  exit: 'exit {code}',
};

const es: typeof en = {
  loading: 'Cargando…',
  retry: 'Reintentar',
  welcomeTitle: 'Configura {system}',
  welcomeBody: 'Escribe el código que muestra tu servidor al ejecutar "faro enroll". Este dispositivo será tu primera llave.',
  joinTitle: 'Añadir este dispositivo',
  joinBody: 'Escribe el código que muestra un dispositivo ya conectado, o escanea su código QR.',
  code: 'Código',
  deviceName: 'Nombre para este dispositivo',
  systemName: 'Nombre del sistema',
  agentName: 'Nombre de tu agente',
  createPasskey: 'Crear passkey',
  haveCode: 'Tengo un código para este dispositivo',
  backToSignIn: 'Volver a iniciar sesión',
  signInTitle: 'Hola de nuevo',
  signInBody: 'Usa la passkey guardada en este dispositivo.',
  signIn: 'Entrar con passkey',
  passkeyCancelled: 'Se cerró la ventana de la passkey. Inténtalo de nuevo cuando quieras.',
  noPasskeySupport: 'Este navegador no admite passkeys.',
  menu: 'Menú',
  devices: 'Dispositivos',
  settings: 'Ajustes',
  signOut: 'Cerrar sesión',
  close: 'Cerrar',
  thisDevice: 'Este dispositivo',
  added: 'Añadido el {date}',
  lastUsed: 'último acceso {date}',
  never: 'nunca',
  remove: 'Quitar',
  confirmRemove: '¿Quitar "{name}"? Se cerrará su sesión en todas partes.',
  addDevice: 'Añadir un dispositivo',
  inviteBody: 'Escanéalo con el dispositivo nuevo, o abre {origin} allí y escribe el código. Sirve una sola vez y caduca en {minutes} minutos.',
  back: 'Volver',
  menuDevicesHint: '{count} registrados',
  menuRootAsk: 'Te pregunta siempre',
  menuRootTrusted: 'Confianza activada',
  menuRootPending: '{count} en espera',
  menuSettingsHint: 'Nombre, idioma',
  updates: 'Actualizaciones',
  updateAvailable: 'Actualización disponible',
  updateUpToDate: 'Al día',
  updateInstalled: 'Versión instalada',
  updateLatest: 'Versión más reciente',
  updateUnknown: 'Desconocida',
  updateCheck: 'Buscar ahora',
  updateNow: 'Actualizar ahora',
  updateConfirm: '¿Actualizar ahora? El sistema se reinicia durante uno o dos minutos y la conversación se reconecta sola.',
  updating: 'Actualizando… Tarda unos minutos. La página se recarga sola al terminar.',
  updateManual: 'Este servidor se instaló antes de que existieran las actualizaciones desde la interfaz. Ejecuta esto una vez en el servidor; después el botón ya funciona:',
  updateCheckFailed: 'No se pudo comprobar si hay actualizaciones: {error}',
  language: 'Idioma',
  languageAuto: 'Automático (idioma del dispositivo)',
  save: 'Guardar',
  saved: 'Guardado',
  copy: 'Copiar',
  copied: 'Copiado',
  rootTitle: '{agent} quiere ejecutar un comando como administrador',
  rootFolder: 'En la carpeta',
  rootMore: '{count} más en espera',
  approve: 'Permitir una vez',
  approveAlways: 'Permitir siempre este comando exacto',
  deny: 'Denegar',
  rootSection: 'Acceso de administrador',
  rootIntro: '{agent} puede hacer cualquier cosa en esta máquina como administrador (root). Elige cuándo tiene que preguntarte antes.',
  trustAsk: 'Preguntarme siempre',
  trustHour: 'Confiar durante 1 hora',
  trustAlways: 'Confiar siempre',
  trustAlwaysWarning: 'Con "confiar siempre", cualquier cosa que consiga manipular a {agent} (una web, un archivo, un correo) puede ejecutar comandos como root sin que los veas.',
  trustActiveUntil: 'Confianza activa hasta {date}',
  rules: 'Permitidos siempre',
  history: 'Comandos de administrador recientes',
  noHistory: 'Todavía nada.',
  decisions: { approved: 'permitido', denied: 'denegado', expired: 'sin respuesta', rule: 'permitido siempre', trusted: 'en confianza' },
  exit: 'salida {code}',
};

export type Language = 'es' | 'en';
export type LanguageChoice = Language | 'auto';

const STORAGE_KEY = 'faro.language';

/** The owner's choice on this device; "auto" follows the browser. */
export function languageChoice(): LanguageChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'es' || stored === 'en' ? stored : 'auto';
  } catch {
    return 'auto'; // storage blocked (private mode): fall back to the browser language
  }
}

/** Saves the choice and reloads, so every screen is rendered in one language. */
export function setLanguageChoice(choice: LanguageChoice): void {
  try {
    if (choice === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    return;
  }
  location.reload();
}

function resolve(choice: LanguageChoice): Language {
  if (choice !== 'auto') return choice;
  return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
}

export const lang: Language = resolve(languageChoice());
export const t = lang === 'es' ? es : en;

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

export function formatDate(ms: number): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);
}
