/**
 * The page a phone opens from the Faro Phone QR code (scanned with the ordinary camera) or link:
 * two big steps, install the app, then open it already linked. No copying, no pasting, no other
 * app. The key in the address is the same private key the app uses; the page works only while
 * that key is valid and phones are allowed.
 */

const TEXT = {
  en: {
    title: 'Faro Phone',
    lead: 'Two steps and {agent} can help you on this phone.',
    step1: 'Install Faro Phone',
    step1Hint: 'If Android asks, allow installing from this browser (Settings → allow), come back and tap Install.',
    step1Done: 'Already installed? Go to step 2.',
    step2: 'Open it, already linked',
    step2Hint: 'Faro Phone opens and asks to link to {host}: tap Link.',
    notAndroid: 'Open this page on the Android phone you want to use: scan the code with its camera.',
    expired: 'This link has expired or was already used. In Faro, open Phones and make a new one.',
    off: 'Phones are switched off in this Faro. In Faro, open Phones and switch them on.',
    privateNote: 'This link is a private key to your Faro: do not share it.',
  },
  es: {
    title: 'Faro Phone',
    lead: 'Dos pasos y {agent} podrá ayudarte en este teléfono.',
    step1: 'Instala Faro Phone',
    step1Hint: 'Si Android lo pide, permite instalar desde este navegador (Ajustes → permitir), vuelve y toca Instalar.',
    step1Done: '¿Ya está instalada? Ve al paso 2.',
    step2: 'Ábrela ya vinculada',
    step2Hint: 'Faro Phone se abre y pregunta si vincularse con {host}: toca Vincular.',
    notAndroid: 'Abre esta página en el teléfono Android que quieres usar: escanea el código con su cámara.',
    expired: 'Este enlace ha caducado o ya se usó. En Faro, abre Teléfonos y crea uno nuevo.',
    off: 'Los teléfonos están desactivados en este Faro. En Faro, abre Teléfonos y actívalos.',
    privateNote: 'Este enlace es una llave privada de tu Faro: no lo compartas.',
  },
};

export type LinkPageState = 'ok' | 'expired' | 'off';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function phoneLinkLanguage(acceptLanguage: string | undefined): 'en' | 'es' {
  return /^\s*es\b/i.test(acceptLanguage ?? '') ? 'es' : 'en';
}

export function renderPhoneLinkPage(options: {
  lang: 'en' | 'es';
  agent: string;
  host: string;
  state: LinkPageState;
  /** Where the app is downloaded (this server's build, or the published one). */
  apkUrl: string;
  /** The app's own link (farophone://pair?url=…). */
  appLink: string;
  /** This page, for when the app is not installed yet. */
  selfUrl: string;
  /** Opened on something other than an Android phone (a computer). */
  android: boolean;
  /** The app's package (this server's own build, or the published app's own). */
  packageName?: string;
}): string {
  const t = TEXT[options.lang];
  const fill = (s: string) => s.replace('{agent}', esc(options.agent)).replace('{host}', esc(options.host));
  // Chrome on Android opens the app through an intent link; without the app it comes back here.
  const query = options.appLink.replace(/^farophone:\/\/pair/, '');
  const intent = `intent://pair${query}#Intent;scheme=farophone;package=${options.packageName ?? 'os.faro.phone'};S.browser_fallback_url=${encodeURIComponent(options.selfUrl + '#install')};end`;
  const body =
    options.state === 'expired'
      ? `<p class="note">${esc(t.expired)}</p>`
      : options.state === 'off'
        ? `<p class="note">${esc(t.off)}</p>`
        : `<p class="lead">${fill(t.lead)}</p>
    ${options.android ? '' : `<p class="note">${esc(t.notAndroid)}</p>`}
    <ol class="steps" id="install">
      <li><span class="n">1</span><div><a class="btn" href="${esc(options.apkUrl)}">${esc(t.step1)}</a>
        <p class="hint">${esc(t.step1Hint)}</p><p class="hint">${esc(t.step1Done)}</p></div></li>
      <li><span class="n">2</span><div><a class="btn go" href="${esc(intent)}">${esc(t.step2)}</a>
        <p class="hint">${fill(t.step2Hint)}</p></div></li>
    </ol>
    <p class="small">${esc(t.privateNote)}</p>`;
  return `<!doctype html>
<html lang="${options.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>${esc(t.title)}</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0d1220;color:#f4f7ff;display:flex;justify-content:center}
  main{max-width:460px;width:100%;padding:28px 20px 40px}
  h1{font-size:28px;margin:8px 0 6px}.face{font-size:40px;text-align:center;text-shadow:0 0 22px #7fd3ff}
  .lead{color:#c9d3e6;font-size:18px;line-height:1.45}
  .steps{list-style:none;padding:0;margin:22px 0;display:grid;gap:18px}
  .steps li{display:flex;gap:14px;align-items:flex-start;background:#151c2e;border:1px solid #263048;border-radius:18px;padding:16px}
  .n{flex:none;width:34px;height:34px;border-radius:50%;background:#ff8a1f;color:#111;font-weight:800;display:grid;place-items:center;font-size:18px}
  .btn{display:block;text-align:center;background:#ff8a1f;color:#111;font-weight:800;font-size:19px;padding:16px;border-radius:14px;text-decoration:none}
  .btn.go{background:#5fe08f}
  .hint{color:#9aa4b8;font-size:15px;line-height:1.4;margin:10px 0 0}
  .note{background:#2a2112;color:#ffcf8a;padding:16px;border-radius:14px;font-size:17px;line-height:1.45}
  .small{color:#6c7894;font-size:13px}
  @keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(95,224,143,.55)}50%{box-shadow:0 0 0 12px rgba(95,224,143,0)}}
  :target .btn.go,.btn.go{animation:pulse 1.8s ease-in-out infinite}
</style></head>
<body><main>
  <div class="face">(◕‿◕)</div>
  <h1>${esc(t.title)}</h1>
  ${body}
</main>
</body></html>`;
}
