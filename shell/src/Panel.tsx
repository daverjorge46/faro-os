import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { createInvite, formatCommand, listDevices, removeDevice, removeRootRule, saveNames, setRootTrust } from './api.ts';
import type { Device, Invite, RootState, SystemState } from './api.ts';
import { fill, formatDate, languageChoice, setLanguageChoice, t } from './i18n.ts';
import type { LanguageChoice } from './i18n.ts';
import { VOICES } from './speech.ts';
import { storeVoice, storedVoice } from './useVoice.ts';

function InviteCard({ invite }: { invite: Invite }) {
  const [copied, setCopied] = useState(false);
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(invite.url);
    qr.make();
    return qr.createSvgTag({ scalable: true, margin: 2 });
  }, [invite.url]);
  const minutes = Math.max(1, Math.round((invite.expiresAt - Date.now()) / 60000));
  const copy = () => {
    void navigator.clipboard.writeText(invite.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="invite">
      <div className="qr" dangerouslySetInnerHTML={{ __html: svg }} />
      <div>
        <code className="invite-code">{invite.code}</code>
        <button className="link" onClick={copy}>
          {copied ? t.copied : t.copy}
        </button>
        <p className="muted small">{fill(t.inviteBody, { origin: location.host, minutes })}</p>
      </div>
    </div>
  );
}

function RootSection({ root, agentName, onChange, onError }: { root: RootState; agentName: string; onChange: (next: RootState) => void; onError: (cause: unknown) => void }) {
  const mode = root.trustUntil === -1 ? 'always' : root.trustUntil > 0 ? 'hour' : 'ask';
  const choose = (minutes: number | 'always' | null) => {
    if (minutes === 'always' && !confirm(fill(t.trustAlwaysWarning, { agent: agentName }))) return;
    setRootTrust(minutes).then(onChange).catch(onError);
  };
  return (
    <section>
      <h3>{t.rootSection}</h3>
      <p className="muted small">{fill(t.rootIntro, { agent: agentName })}</p>
      <div className="segmented" role="radiogroup" aria-label={t.rootSection}>
        <button role="radio" aria-checked={mode === 'ask'} onClick={() => choose(null)}>
          {t.trustAsk}
        </button>
        <button role="radio" aria-checked={mode === 'hour'} onClick={() => choose(60)}>
          {t.trustHour}
        </button>
        <button role="radio" aria-checked={mode === 'always'} onClick={() => choose('always')}>
          {t.trustAlways}
        </button>
      </div>
      {mode === 'hour' && <p className="muted small">{fill(t.trustActiveUntil, { date: formatDate(root.trustUntil) })}</p>}
      {mode === 'always' && <p className="warning small">{fill(t.trustAlwaysWarning, { agent: agentName })}</p>}

      {root.rules.length > 0 && (
        <>
          <h4>{t.rules}</h4>
          <ul className="commands">
            {root.rules.map((argv) => (
              <li key={JSON.stringify(argv)}>
                <code>{formatCommand(argv)}</code>
                <button className="link danger" onClick={() => removeRootRule(argv).then(onChange).catch(onError)}>
                  {t.remove}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>{t.history}</h4>
      {root.audit.length === 0 ? (
        <p className="muted small">{t.noHistory}</p>
      ) : (
        <ul className="commands">
          {root.audit.slice(0, 12).map((entry) => (
            <li key={entry.id}>
              <div>
                <code>{formatCommand(entry.argv)}</code>
                <p className="muted small">
                  {formatDate(entry.createdAt)} · <span className={`decision decision-${entry.decision}`}>{t.decisions[entry.decision]}</span>
                  {entry.decidedBy ? ` (${entry.decidedBy})` : ''}
                  {entry.exitCode !== null ? ` · ${fill(t.exit, { code: entry.exitCode })}` : ''}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Panel({
  state,
  root,
  onRootChange,
  onStateChange,
  onOpenModels,
  onClose,
  onSignOut,
}: {
  state: SystemState;
  root: RootState | null;
  onRootChange: (next: RootState) => void;
  onStateChange: (next: SystemState) => void;
  onOpenModels: () => void;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [systemName, setSystemName] = useState(state.systemName);
  const [agentName, setAgentName] = useState(state.agentName);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  const loadDevices = useCallback(() => {
    listDevices().then(setDevices).catch(report);
  }, []);
  useEffect(loadDevices, [loadDevices]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const remove = (device: Device) => {
    if (!confirm(fill(t.confirmRemove, { name: device.name }))) return;
    setError('');
    removeDevice(device.id).then(loadDevices).catch(report);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    saveNames({ systemName, agentName })
      .then((names) => {
        onStateChange({ ...state, ...names });
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      })
      .catch(report);
  };

  return (
    <div className="scrim" onClick={onClose}>
      <aside className="panel" role="dialog" aria-modal="true" aria-label={t.menu} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>{state.systemName}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t.close} title={t.close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <button className="button nav-button" onClick={onOpenModels}>
          {t.models}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>

        <section>
          <h3>{t.devices}</h3>
          <ul className="devices">
            {devices.map((device) => (
              <li key={device.id}>
                <div>
                  <strong>{device.name}</strong>
                  {device.current && <span className="badge">{t.thisDevice}</span>}
                  <p className="muted small">
                    {fill(t.added, { date: formatDate(device.createdAt) })} ·{' '}
                    {fill(t.lastUsed, { date: device.lastUsedAt ? formatDate(device.lastUsedAt) : t.never })}
                  </p>
                </div>
                {!device.current && devices.length > 1 && (
                  <button className="link danger" onClick={() => remove(device)}>
                    {t.remove}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {invite ? (
            <InviteCard invite={invite} />
          ) : (
            <button className="button" onClick={() => createInvite().then(setInvite).catch(report)}>
              {t.addDevice}
            </button>
          )}
        </section>

        {root && <RootSection root={root} agentName={state.agentName} onChange={onRootChange} onError={report} />}

        <section>
          <h3>{t.settings}</h3>
          <form className="settings" onSubmit={save}>
            <label>
              <span>{t.agentName}</span>
              <input value={agentName} onChange={(e) => setAgentName(e.target.value)} maxLength={40} required />
            </label>
            <label>
              <span>{t.systemName}</span>
              <input value={systemName} onChange={(e) => setSystemName(e.target.value)} maxLength={40} required />
            </label>
            <button className="button" type="submit">
              {saved ? t.saved : t.save}
            </button>
          </form>
          <label>
            <span>{t.voice}</span>
            <select defaultValue={storedVoice().id} onChange={(e) => storeVoice(e.target.value)}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t.language}</span>
            {/* Language names are shown in their own language so they are readable from either one. */}
            <select value={languageChoice()} onChange={(e) => setLanguageChoice(e.target.value as LanguageChoice)}>
              <option value="auto">{t.languageAuto}</option>
              <option value="es">Español</option>
              <option value="en">English</option>
            </select>
          </label>
        </section>

        <p className="form-error" role="alert">
          {error}
        </p>
        <button className="button quiet" onClick={onSignOut}>
          {t.signOut}
        </button>
      </aside>
    </div>
  );
}
