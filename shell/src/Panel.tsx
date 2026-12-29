import { useLayer } from './layers.ts';
import { HealthSection } from './health-settings.tsx';
import { useBackHome } from './back.ts';
import { CareSection } from './care-settings.tsx';
import { MindSection } from './mind-settings.tsx';
import { ConnectionsSection } from './connections-settings.tsx';
import { FamilyPanel } from './companion-family.tsx';
import { ManualSection } from './Manual.tsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { startUpdate, useUpdatesAvailable } from './UpdateAll.tsx';
import type { FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { PhonesSection } from './Phones.tsx';
import { checkUpdate, restartEngine, createInvite, formatCommand, getBrain, getHub, getPeople, listDevices, removePerson, removeDevice, removeRootRule, saveNames, setRootTrust } from './api.ts';
import type { BrainStatus, Device, HubState, Invite, PeopleState, RootState, SystemState, UpdateStatus } from './api.ts';
import { BrainSection } from './Brain.tsx';
import { AskSection } from './Hub.tsx';
import { VaultSection } from './Vault.tsx';
import { CallVoiceSection, HandsSection, VoiceSection } from './VoiceSettings.tsx';
import { FamilySection } from './FamilySettings.tsx';
import { UsageSection } from './UsageSettings.tsx';
import { BackdropSettings } from './backdrop-settings.tsx';
import { prefs as currentPrefs, setPrefs } from './prefs.ts';
import type { EnterSends, StartView, TextSize, Theme } from './prefs.ts';
import { fill, formatDate, languageChoice, setLanguageChoice, t } from './i18n.ts';
import type { LanguageChoice } from './i18n.ts';
import { copyText } from './copy.ts';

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
    void copyText(invite.code).then((ok) => {
      if (!ok) return;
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
  // There is no "trust forever": at most an hour here (a day through the API), then it asks again.
  const mode = root.trustUntil > 0 ? 'hour' : 'ask';
  const choose = (minutes: number | null) => {
    setRootTrust(minutes).then(onChange).catch(onError);
  };
  return (
    <section>
      <p className="muted small">{fill(t.rootIntro, { agent: agentName })}</p>
      <div className="segmented" role="radiogroup" aria-label={t.rootSection}>
        <button role="radio" aria-checked={mode === 'ask'} onClick={() => choose(null)}>
          {t.trustAsk}
        </button>
        <button role="radio" aria-checked={mode === 'hour'} onClick={() => choose(60)}>
          {t.trustHour}
        </button>
      </div>
      {mode === 'hour' && <p className="muted small">{fill(t.trustActiveUntil, { date: formatDate(root.trustUntil) })}</p>}
      <p className="muted small">{t.rulesNote}</p>

      {root.rules.length > 0 && (
        <>
          <h4>{t.rules}</h4>
          <ul className="commands">
            {root.rules.map((rule) => (
              <li key={JSON.stringify(rule)}>
                <div>
                  <code>{formatCommand(rule.argv)}</code>
                  <p className="muted small">{fill(t.ruleWhere, { cwd: rule.cwd, files: String(Object.keys(rule.files).length) })}</p>
                </div>
                <button className="link danger" onClick={() => removeRootRule(rule.argv, rule.cwd).then(onChange).catch(onError)}>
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
                  {entry.exitCode !== null ? ` · ${entry.exitCode === 0 ? fill(t.exit, { code: entry.exitCode }) : fill(t.exitFailed, { code: entry.exitCode })}` : ''}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export type PanelSection = 'menu' | 'manual' | 'faces' | 'care' | 'mind' | 'connections' | 'ask' | 'brain' | 'vault' | 'people' | 'family' | 'usage' | 'devices' | 'phones' | 'root' | 'voice' | 'settings' | 'update' | 'health';

function UpdateSection({ update, onChange, onError }: { update: UpdateStatus | null; onChange: (next: UpdateStatus) => void; onError: (cause: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  // One button updates Faro and, inside the app, Faro Phone too (UpdateAll.tsx).
  const all = useUpdatesAvailable(true);
  const run = (action: () => Promise<UpdateStatus>) => {
    setBusy(true);
    action()
      .then(onChange)
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const short = (commit: string | undefined) => (commit ? commit.slice(0, 7) : t.updateUnknown);
  const when = (date: string | undefined) => (date ? ` · ${formatDate(Date.parse(date))}` : '');

  if (!update) return <p className="muted">{t.loading}</p>;
  if (update.updating) return <p className="notice-amber">{t.updating}</p>;
  return (
    <section>
      <dl className="facts">
        <dt>{t.updateInstalled}</dt>
        <dd>
          <code>{short(update.installed?.commit)}</code>
          {when(update.installed?.date)}
        </dd>
        {update.latest && (
          <>
            <dt>{t.updateLatest}</dt>
            <dd>
              <code>{short(update.latest.commit)}</code>
              {when(update.latest.date)}
              <p className="muted small">{update.latest.summary}</p>
            </dd>
          </>
        )}
      </dl>
      {update.error && <p className="muted small">{fill(t.updateCheckFailed, { error: update.error })}</p>}
      <div className="engine-restart">
        <div>
          <strong>{t.engineRestart}</strong>
          <p className="muted small">{t.engineRestartHint}</p>
        </div>
        <button
          type="button"
          className="button quiet"
          disabled={busy}
          onClick={() => {
            if (!confirm(t.engineRestartConfirm)) return;
            setBusy(true);
            restartEngine()
              .then(() => window.setTimeout(() => setBusy(false), 15_000))
              .catch((e: unknown) => {
                setBusy(false);
                onError(e);
              });
          }}
        >
          {busy ? t.engineRestarting : t.engineRestartButton}
        </button>
      </div>
      {update.signature && (
        <p className={update.signature.verdict === 'good' ? 'muted small' : 'warning small'}>
          {update.signature.verdict === 'good' ? `✓ ${t.updateSigned}` : fill(t.updateSignatureBad, { why: update.signature.verdict })}
        </p>
      )}
      {update.installed && !update.available && update.latest && <p className="wizard-ok">{t.updateUpToDate}</p>}
      {update.managedBy && <p className="muted small">{fill(t.updateManaged, { name: update.managedBy })}</p>}
      {!update.canUpdate && !update.managedBy && (
        <>
          <p className="muted small">{t.updateManual}</p>
          <pre className="command">{`cd faro-os && git pull\nsudo ./install/install.sh --domain ${location.hostname}`}</pre>
        </>
      )}
      {all.phoneUpdate && <p className="small fp-update">{t.updateAllAvailable}</p>}
      {(!update.managedBy || all.phoneUpdate) && <div className="approval-actions">
        <button className="button" disabled={busy || !update.installed} onClick={() => run(checkUpdate)}>
          {t.updateCheck}
        </button>
        <button className="button primary" disabled={busy || !all.any} onClick={startUpdate}>
          {t.updateAllButton}
        </button>
      </div>}
    </section>
  );
}

const ICONS: Record<string, string> = {
  connections: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1 M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
  mind: 'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3Z',
  care: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  faces: 'M8 10a2.5 2.5 0 1 0 0-5a2.5 2.5 0 0 0 0 5Z M16 10a2.5 2.5 0 1 0 0-5a2.5 2.5 0 0 0 0 5Z M3 19c0-3 2.2-5 5-5s5 2 5 5 M11 19c0-3 2.2-5 5-5s5 2 5 5',
  manual: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5zM4 21a2 2 0 0 1 2-2h13M9 7h6M9 11h4',
  voice: 'M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3',
  usage: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  family: 'M3 11l9-7 9 7M5 9.500V20h14V9.500M12 17.500s-3-1.800-3-3.800a1.600 1.600 0 0 1 3-.800a1.600 1.600 0 0 1 3 .800c0 2-3 3.800-3 3.800z',
  phones: 'M8 2h8a2 2 0 012 2v16a2 2 0 01-2 2H8a2 2 0 01-2-2V4a2 2 0 012-2zM11 18h2',
  ask: 'M4 5h16v11H9l-5 4V5zM8 9h8M8 12h5',
  brain: 'M12 4a4 4 0 0 0-4 4a4 4 0 0 0-2 7a4 4 0 0 0 6 4V4zM12 4a4 4 0 0 1 4 4a4 4 0 0 1 2 7a4 4 0 0 1-6 4',
  people: 'M9 11a3.500 3.500 0 1 0 0-7a3.500 3.500 0 0 0 0 7zM2.500 20c0-3.500 3-6 6.500-6s6.500 2.500 6.500 6M16 4.500a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .800 3.500 2.700 3.500 5.500',
  vault: 'M4 5h16v14H4zM12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 9v1.500M18 9v6',
  models: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  devices: 'M4 6h11v9H4zM2 18h15M18 9h3v9h-3z',
  root: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.500-7-10V6l7-3zM9.500 12l2 2 3.500-4',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  update: 'M20 12a8 8 0 1 1-2.300-5.600M20 4v4h-4',
};

function PeopleSection({ people, agentName, onChange, onError }: { people: PeopleState; agentName: string; onChange: (next: PeopleState) => void; onError: (cause: unknown) => void }) {
  if (!people.google) {
    return (
      <section>
        <p className="muted small">{t.peopleSetup}</p>
        <pre className="command">sudo faro google</pre>
      </section>
    );
  }
  return (
    <section>
      <p className="muted small">{fill(t.peopleIntro, { agent: agentName })}</p>
      <p className="warning small">{fill(t.peopleWarning, { agent: agentName })}</p>
      <ul className="devices">
        {people.users.map((person) => (
          <li key={person.email}>
            <div>
              <strong className="wrap">{person.email}</strong>
              <p className="muted small">
                {t.roles[person.role]} · {fill(t.lastUsed, { date: person.lastSignInAt ? formatDate(person.lastSignInAt) : t.never })}
              </p>
            </div>
            {person.role !== 'admin' && (
              <button className="link danger" onClick={() => confirm(fill(t.peopleRemoveConfirm, { email: person.email })) && removePerson(person.email).then(onChange).catch(onError)}>
                {t.remove}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">{t.peopleOnlyYou}</p>
    </section>
  );
}

/** Faro is this tablet's home screen (a dashboard tablet): only there is the car view a start view. */
const carTablet = () => {
  try {
    return !!(window as unknown as { FaroPhone?: { isHome?(): boolean } }).FaroPhone?.isHome?.();
  } catch {
    return false;
  }
};

/** How Faro looks and behaves on this device. */
function Appearance() {
  const [p, setP] = useState(currentPrefs());
  const set = (change: Parameters<typeof setPrefs>[0]) => setP(setPrefs(change));
  // Faro Phone hears it at once, so the next call or "Hey Norton" opens the chosen view.
  const pickStart = (view: StartView) => {
    set({ startView: view });
    const app = (window as unknown as { FaroPhone?: { companion?(on: boolean): void } }).FaroPhone;
    app?.companion?.(view === 'companion');
  };
  return (
    <>
      <label>
        <span>{t.prefTheme}</span>
        <select value={p.theme} onChange={(e) => set({ theme: e.target.value as Theme })}>
          <option value="auto">{t.prefThemeAuto}</option>
          <option value="light">{t.prefThemeLight}</option>
          <option value="dark">{t.prefThemeDark}</option>
        </select>
      </label>
      <label>
        <span>{t.prefTextSize}</span>
        <select value={p.textSize} onChange={(e) => set({ textSize: e.target.value as TextSize })}>
          <option value="small">{t.prefSizes.small}</option>
          <option value="normal">{t.prefSizes.normal}</option>
          <option value="large">{t.prefSizes.large}</option>
          <option value="larger">{t.prefSizes.larger}</option>
        </select>
      </label>
      <label>
        <span>{t.prefEnter}</span>
        <select value={p.enterSends} onChange={(e) => set({ enterSends: e.target.value as EnterSends })}>
          <option value="auto">{t.askAuto}</option>
          <option value="always">{t.prefEnterAlways}</option>
          <option value="never">{t.prefEnterNever}</option>
        </select>
        {p.enterSends === 'auto' && <small className="muted">{t.prefEnterAuto}</small>}
      </label>
      <label>
        <span>{t.prefStartView}</span>
        <select value={p.startView} onChange={(e) => pickStart(e.target.value as StartView)}>
          <option value="companion">{t.compTitle}</option>
          <option value="normal">{t.prefStartNormal}</option>
          {/* The car view is for a dashboard tablet where Faro is the home screen; on a phone the
              car is Android Auto's own screen (Faro Phone's "Talk with…" there), so it is not offered. */}
          {(carTablet() || p.startView === 'car') && <option value="car">{t.prefStartCar}</option>}
        </select>
      </label>
      <p className="muted small">{t.prefNote}</p>
    </>
  );
}

function NavItem({ icon, title, hint, badge, onClick }: { icon: string; title: string; hint?: string; badge?: string; onClick: () => void }) {
  return (
    <button className="nav-item" onClick={onClick}>
      <span className="nav-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d={ICONS[icon]} /></svg>
      </span>
      <span className="nav-text">
        <strong>{title}</strong>
        {hint && <span className="muted small">{hint}</span>}
      </span>
      {badge && <span className="badge">{badge}</span>}
      <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
    </button>
  );
}

export function Panel({
  state,
  root,
  update,
  initialSection = 'menu',
  onRootChange,
  onUpdateChange,
  onStateChange,
  onClose,
  onSignOut,
}: {
  state: SystemState;
  root: RootState | null;
  update: UpdateStatus | null;
  initialSection?: PanelSection;
  onRootChange: (next: RootState) => void;
  onUpdateChange: (next: UpdateStatus) => void;
  onStateChange: (next: SystemState) => void;
  onClose: () => void;
  onSignOut: () => void;
}) {
  const [section, setSection] = useState<PanelSection>(initialSection);
  const [devices, setDevices] = useState<Device[]>([]);
  const [hub, setHub] = useState<HubState | null>(null);
  const [people, setPeople] = useState<PeopleState | null>(null);
  const [brain, setBrain] = useState<BrainStatus | null>(null);
  const admin = state.admin;
  const [invite, setInvite] = useState<Invite | null>(null);
  const [systemName, setSystemName] = useState(state.systemName);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  const phoneNews = useUpdatesAvailable(state.admin);
  const loadDevices = useCallback(() => {
    if (admin) listDevices().then(setDevices).catch(report);
  }, [admin]);
  useEffect(loadDevices, [loadDevices]);
  useEffect(() => {
    getHub().then(setHub).catch(report);
    if (admin) getPeople().then(setPeople).catch(report);
    if (admin) getBrain().then(setBrain).catch(report);
  }, [admin]);

  // Escape closes this only when it is the layer on top (never the one under an approval).
  useLayer(true, onClose);

  const open = (next: PanelSection) => {
    setError('');
    setSection(next);
  };
  // The back gesture: a section goes back to the menu; the menu goes to the animated screen.
  useBackHome(() => (section !== 'menu' ? open('menu') : onClose()));

  const remove = (device: Device) => {
    if (!confirm(fill(t.confirmRemove, { name: device.name }))) return;
    setError('');
    removeDevice(device.id).then(loadDevices).catch(report);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    saveNames({ systemName })
      .then((names) => {
        onStateChange({ ...state, ...names });
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      })
      .catch(report);
  };

  const titles: Record<PanelSection, string> = {
    menu: t.menu,
    manual: t.manual,
    faces: t.famTitle,
    care: t.careTitle,
    mind: t.mindTitle,
    connections: t.connTitle,
    ask: t.ask,
    voice: t.voiceSettings,
    brain: t.brain,
    vault: t.vault,
    people: t.people,
    family: t.familyAll,
    usage: t.usage,
    devices: t.devices,
    phones: t.phones,
    root: t.rootSection,
    settings: t.settings,
    update: t.updates,
    health: t.hlTitle,
  };
  const pending = root?.pending.length ?? 0;
  const trusted = !!root && root.trustUntil !== 0;
  const storedKeys = hub ? hub.providers.filter((p) => p.configured).length + hub.others.length : 0;

  return (
    <div className="scrim" onClick={onClose}>
      <aside className="panel" role="dialog" aria-modal="true" aria-label={t.menu} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          {section !== 'menu' && (
            <button className="icon-button" onClick={() => open('menu')} aria-label={t.back} title={t.back}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            </button>
          )}
          <h2>{titles[section]}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t.close} title={t.close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {section === 'menu' && (
          <>
            <nav className="nav">
              {/* Each group is one card of rows; Settings sits at the top, where people look for it first. */}
              <div className="nav-card">
                {admin && <NavItem icon="settings" title={t.settings} hint={t.menuSettingsHint} onClick={() => open('settings')} />}
                <NavItem icon="manual" title={t.manual} hint={fill(t.manualHint, { agent: state.agentName })} onClick={() => open('manual')} />
              </div>
              {admin && (
                <>
                  <h3 className="nav-group">{state.agentName}</h3>
                  <div className="nav-card">
                    <NavItem icon="connections" title={t.connTitle} hint={fill(t.connHint, { agent: state.agentName })} onClick={() => open('connections')} />
                    <NavItem icon="mind" title={t.mindTitle} hint={fill(t.mindHint, { agent: state.agentName })} onClick={() => open('mind')} />
                    <NavItem icon="voice" title={t.voiceSettings} hint={fill(t.voiceSettingsHint, { agent: state.agentName })} onClick={() => open('voice')} />
                    <NavItem icon="brain" title={t.brain} hint={brain ? (brain.ready ? fill(t.brainHint, { count: brain.files.length }) : t.brainOff) : undefined} badge={brain?.error ? '!' : undefined} onClick={() => open('brain')} />
                    {/* One place for the family: who may write to the agent on WhatsApp, and whose faces it knows. */}
                    <NavItem icon="family" title={t.familyAll} hint={fill(t.familyAllHint, { agent: state.agentName })} onClick={() => open('family')} />
                    <NavItem icon="care" title={t.careTitle} hint={fill(t.careHint, { agent: state.agentName })} onClick={() => open('care')} />
                    <NavItem icon="usage" title={t.usage} hint={t.usageHint} onClick={() => open('usage')} />
                  </div>

                  <h3 className="nav-group">{t.navGroupPhone}</h3>
                  <div className="nav-card">
                    <NavItem icon="phones" title={t.phones} hint={state.engineDevices ? t.phonesHintOn : fill(t.phonesHintOff, { agent: state.agentName })} onClick={() => open('phones')} />
                    <NavItem icon="devices" title={t.devices} hint={fill(t.menuDevicesHint, { count: devices.length })} onClick={() => open('devices')} />
                  </div>

                  <h3 className="nav-group">{t.navGroupSecurity}</h3>
                  <div className="nav-card">
                    <NavItem icon="vault" title={t.vault} hint={hub ? fill(t.vaultHint, { count: storedKeys }) : undefined} onClick={() => open('vault')} />
                    <NavItem
                      icon="root"
                      title={t.rootSection}
                      hint={trusted ? t.menuRootTrusted : t.menuRootAsk}
                      badge={pending ? fill(t.menuRootPending, { count: pending }) : undefined}
                      onClick={() => open('root')}
                    />
                    {/* Faro is one person's: this shows only while someone added before is still there, to remove them. */}
                    {people && people.users.some((u) => u.role !== 'admin') && <NavItem icon="people" title={t.people} hint={people ? (people.google ? fill(t.peopleHint, { count: people.users.length }) : t.peopleOff) : undefined} onClick={() => open('people')} />}
                  </div>

                  <h3 className="nav-group">{t.navGroupSystem}</h3>
                  <div className="nav-card">
                    <NavItem icon="checklist" title={t.hlTitle} hint={t.hlHint} onClick={() => open('health')} />
                    <NavItem
                      icon="update"
                      title={t.updates}
                      hint={update?.installed ? update.installed.commit.slice(0, 7) : undefined}
                      badge={update?.available || phoneNews.phoneUpdate ? t.updateAvailable : undefined}
                      onClick={() => open('update')}
                    />
                  </div>
                </>
              )}
            </nav>
            {state.user && <p className="muted small push-down">{fill(t.signedInAs, { email: state.user.email })}</p>}
            <button className={state.user ? 'button quiet' : 'button quiet push-down'} onClick={onSignOut}>
              {t.signOut}
            </button>
          </>
        )}

        {(section === 'ask' || section === 'vault') && !hub && <p className="muted">{t.loading}</p>}
        {section === 'ask' && hub && <AskSection hub={hub} agentName={state.agentName} onChange={setHub} onError={report} />}
        {section === 'brain' && brain && <BrainSection brain={brain} agentName={state.agentName} onChange={setBrain} onError={report} />}
        {section === 'people' && people && <PeopleSection people={people} agentName={state.agentName} onChange={setPeople} onError={report} />}
        {section === 'manual' && <ManualSection agentName={state.agentName} />}
        {section === 'faces' && <FamilyPanel agent={state.agentName} embedded />}
        {section === 'care' && <CareSection agent={state.agentName} />}
        {section === 'connections' && (
          <ConnectionsSection
            agent={state.agentName}
            onTry={(text) => {
              window.dispatchEvent(new CustomEvent('faro:try', { detail: text }));
              onClose();
            }}
          />
        )}
        {section === 'mind' && <MindSection agent={state.agentName} onVoice={admin ? () => open('voice') : undefined} onKeys={admin ? () => open('vault') : undefined} onError={report} />}
        {section === 'usage' && admin && <UsageSection onError={report} />}
        {section === 'family' && admin && (
          <>
            <h3 className="nav-group">{t.family}</h3>
            <FamilySection agentName={state.agentName} onError={report} />
            <h3 className="nav-group">{t.famTitle}</h3>
            <FamilyPanel agent={state.agentName} embedded />
          </>
        )}
        {section === 'vault' && hub && <VaultSection hub={hub} agentName={state.agentName} onChange={setHub} onError={report} />}

        {section === 'devices' && (
          <section>
            <p className="muted small">
              {t.devicesNotPhones}{' '}
              <button type="button" className="link-button" onClick={() => open('phones')}>
                {t.phones} →
              </button>
            </p>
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
            <p className="muted small">{t.oneDevice}</p>
            {invite ? (
              <>
                {devices.length > 0 && <p className="warning small">{t.replaceDeviceWarning}</p>}
                <InviteCard invite={invite} />
              </>
            ) : (
              <button
                className="button"
                onClick={() => (devices.length === 0 || confirm(t.replaceDeviceConfirm)) && createInvite().then(setInvite).catch(report)}
              >
                {devices.length ? t.replaceDevice : t.addDevice}
              </button>
            )}
          </section>
        )}

        {section === 'root' && root && <RootSection root={root} agentName={state.agentName} onChange={onRootChange} onError={report} />}

        {section === 'voice' && admin && (
          <>
            <VoiceSection agentName={state.agentName} onError={report} />
            <CallVoiceSection agentName={state.agentName} onError={report} />
          <HandsSection agentName={state.agentName} onError={report} />
          </>
        )}
        {section === 'phones' && admin && <PhonesSection state={state} onState={onStateChange} onError={report} />}

        {section === 'settings' && (
          <section>
            <form className="settings" onSubmit={save}>
              <label>
                <span>{t.systemName}</span>
                <input value={systemName} onChange={(e) => setSystemName(e.target.value)} maxLength={40} required />
              </label>
              <button className="button" type="submit">
                {saved ? t.saved : t.save}
              </button>
            </form>
            <label>
              <span>{t.language}</span>
              {/* Language names are shown in their own language so they are readable from either one. */}
              <select value={languageChoice()} onChange={(e) => setLanguageChoice(e.target.value as LanguageChoice)}>
                <option value="auto">{t.languageAuto}</option>
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
            </label>
            <Appearance />
            <BackdropSettings />
            <div className="setup-again">
              <div>
                <strong>{t.setupAgain}</strong>
                <p className="muted small">{t.setupAgainHint}</p>
              </div>
              <button
                type="button"
                className="button"
                onClick={() => {
                  sessionStorage.removeItem('faro.setup-step');
                  void saveNames({ setupDone: false }).then(() => location.assign('/faro/'), (e: unknown) => report(e instanceof Error ? e.message : String(e)));
                }}
              >
                {t.setupStart}
              </button>
            </div>
          </section>
        )}

        {section === 'health' && admin && <HealthSection onGo={(next) => open(next as PanelSection)} />}
        {section === 'update' && <UpdateSection update={update} onChange={onUpdateChange} onError={report} />}

        <p className="form-error" role="alert">
          {error}
        </p>
      </aside>
    </div>
  );
}
