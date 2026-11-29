/*
 * Faro overlay: a thin layer faro-core adds to the agent's own interface.
 *
 * It shows the owner, wherever they are in that interface, the two things only
 * Faro knows about: requests to run commands as administrator, and updates.
 * A small button opens Faro's own pages (devices, administrator access, updates).
 * Everything lives in a closed shadow root so the agent's interface and this
 * layer cannot restyle each other. No dependencies.
 */
(() => {
  if (window.top !== window || document.getElementById('faro-overlay-host')) return;

  const lang = (() => {
    try {
      const stored = localStorage.getItem('faro.language');
      if (stored === 'es' || stored === 'en') return stored;
    } catch {}
    return navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
  })();
  const T = {
    es: {
      title: 'quiere ejecutar un comando como administrador',
      agent: 'El agente',
      folder: 'En la carpeta',
      allow: 'Permitir una vez',
      always: 'Permitir siempre este comando exacto',
      deny: 'Denegar',
      more: (n) => `${n} más en espera`,
      menu: 'Sistema: dispositivos, administrador, actualizaciones',
      update: 'Hay una actualización de Faro',
    },
    en: {
      title: 'wants to run a command as administrator',
      agent: 'The agent',
      folder: 'In folder',
      allow: 'Allow once',
      always: 'Always allow this exact command',
      deny: 'Deny',
      more: (n) => `${n} more waiting`,
      menu: 'System: devices, administrator, updates',
      update: 'A Faro update is available',
    },
  }[lang];

  const host = document.createElement('div');
  host.id = 'faro-overlay-host';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
      .fab { position: fixed; right: 14px; bottom: calc(96px + env(safe-area-inset-bottom)); z-index: 2147483000;
        width: 40px; height: 40px; border-radius: 50%; border: 1px solid #2a3350; background: #131929; cursor: pointer;
        display: grid; place-items: center; box-shadow: 0 6px 20px rgb(0 0 0 / .35); }
      .fab .lamp { width: 14px; height: 14px; border-radius: 50%; background: radial-gradient(circle at 40% 35%, #fff3d6, #ffb547 70%);
        box-shadow: 0 0 12px 2px rgb(255 181 71 / .6); }
      .fab .dot { position: absolute; top: 2px; right: 2px; width: 11px; height: 11px; border-radius: 50%; background: #ff6b6b;
        border: 2px solid #131929; display: none; }
      .fab.alert .dot { display: block; }
      .scrim { position: fixed; inset: 0; z-index: 2147483001; display: grid; place-items: center; padding: 20px;
        background: rgb(0 0 0 / .55); backdrop-filter: blur(6px); }
      .card { width: min(100%, 460px); max-height: 100%; overflow: auto; display: grid; gap: 14px; padding: 24px;
        border-radius: 18px; border: 1px solid #ffb547; background: #131929; color: #e9edf6; text-align: center;
        box-shadow: 0 0 60px rgb(255 181 71 / .25); }
      h2 { margin: 0; font-size: 1.1rem; line-height: 1.3; }
      pre { margin: 0; padding: 14px; max-height: 40vh; overflow: auto; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere;
        border-radius: 12px; border: 1px solid #232b40; background: #080b14; color: #e9edf6;
        font: .88rem ui-monospace, 'SF Mono', Menlo, Consolas, monospace; }
      .muted { color: #8e98b0; font-size: .82rem; margin: 0; }
      .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      button.act { min-height: 46px; border-radius: 999px; border: 1px solid #232b40; background: #1a2135; color: #e9edf6;
        font-weight: 600; font-size: .95rem; cursor: pointer; }
      button.primary { border-color: transparent; background: linear-gradient(135deg, #ffb547, #ff7a59); color: #1a1204; }
      button.link { border: 0; background: none; color: #ffb547; font-weight: 600; font-size: .9rem; cursor: pointer; padding: 6px; }
      button:disabled { opacity: .45; cursor: default; }
    </style>
    <button class="fab" part="fab"><span class="lamp"></span><span class="dot"></span></button>
    <div class="modal"></div>`;
  const fab = shadow.querySelector('.fab');
  const modal = shadow.querySelector('.modal');
  fab.title = T.menu;
  fab.setAttribute('aria-label', T.menu);
  fab.addEventListener('click', () => location.assign('/faro/'));

  const formatCommand = (argv) =>
    argv.map((p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`)).join(' ');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  let agentName = T.agent;
  let shownId = null;
  let updateAvailable = false;

  const api = (path, init) => fetch(`/faro/api${path}`, { credentials: 'same-origin', ...init });

  function render(pending) {
    fab.classList.toggle('alert', pending.length > 0 || updateAvailable);
    fab.title = pending.length ? T.title : updateAvailable ? T.update : T.menu;
    const request = pending[0];
    if (!request) {
      shownId = null;
      modal.innerHTML = '';
      return;
    }
    if (request.id === shownId) return;
    shownId = request.id;
    modal.innerHTML = `
      <div class="scrim"><section class="card" role="alertdialog" aria-modal="true">
        <h2>${esc(agentName)} ${esc(T.title)}</h2>
        <pre>${esc(formatCommand(request.argv))}</pre>
        <p class="muted">${esc(T.folder)} <code>${esc(request.cwd)}</code></p>
        <div class="row">
          <button class="act primary" data-a="allow" disabled>${esc(T.allow)}</button>
          <button class="act" data-a="deny" disabled>${esc(T.deny)}</button>
        </div>
        <button class="link" data-a="always" disabled>${esc(T.always)}</button>
        ${pending.length > 1 ? `<p class="muted">${esc(T.more(pending.length - 1))}</p>` : ''}
      </section></div>`;
    const buttons = [...modal.querySelectorAll('button')];
    // Arm after a moment: a second tap meant for a previous dialog must not approve this one.
    setTimeout(() => buttons.forEach((b) => (b.disabled = false)), 700);
    for (const button of buttons) {
      button.addEventListener('click', (event) => {
        // Only a real tap or click: a script running in the page cannot approve on the owner's behalf.
        if (!event.isTrusted) return;
        buttons.forEach((b) => (b.disabled = true));
        const action = button.dataset.a;
        api(`/root/requests/${encodeURIComponent(request.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approve: action !== 'deny', remember: action === 'always' }),
        })
          .catch(() => undefined)
          .finally(refresh);
      });
    }
  }

  let latest = 0;
  function refresh() {
    const ticket = ++latest;
    api('/root')
      .then((r) => (r.ok ? r.json() : null))
      .then((root) => {
        if (root && ticket === latest) render(root.pending || []);
      })
      .catch(() => undefined);
  }

  function checkUpdate() {
    api('/update')
      .then((r) => (r.ok ? r.json() : null))
      .then((status) => {
        updateAvailable = !!status?.available && !status.updating;
        refresh();
      })
      .catch(() => undefined);
  }

  function start() {
    document.body.appendChild(host);
    api('/state')
      .then((r) => r.json())
      .then((state) => {
        if (state?.agentName) agentName = state.agentName;
        // Root requests and updates are the administrator's; a member's page does not ask about them.
        if (!state?.admin) return;
        refresh();
        checkUpdate();
        setInterval(checkUpdate, 30 * 60 * 1000);
        const stream = new EventSource('/faro/api/root/stream');
        stream.onmessage = refresh;
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
      })
      .catch(() => undefined);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
