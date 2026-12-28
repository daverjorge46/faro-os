import { EmojiPicker } from './EmojiPicker.tsx';
import { useEffect, useRef, useState } from 'react';
import { saveNames } from './api.ts';
import { ConnectAI } from './ConnectAI.tsx';
import { FamilyAiCard } from './family-ai.tsx';
import type { SystemState } from './api.ts';
import { fill, lang, languageChoice, setLanguageChoice, t, errorText, toneTextsAll } from './i18n.ts';
import type { LanguageChoice } from './i18n.ts';
import { Orb } from './Orb.tsx';
import { prefs, setPrefs } from './prefs.ts';
import { previousAnswers, withBlock } from './setup-block.ts';
import { FARO_SOUL, identityFile, identityValue, lacksBody } from './agent-files.ts';
import { FaroPhoneCard } from './FaroPhone.tsx';
import type { Theme } from './prefs.ts';

type Request = <T>(method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>;

const STEPS = ['welcome', 'agent', 'personality', 'models', 'phone', 'done'] as const;
type Step = (typeof STEPS)[number];
const PROGRESS = 'faro.setup-step';
const TONES = ['warm', 'direct', 'playful', 'calm'] as const;
type Tone = (typeof TONES)[number];

async function squareImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  canvas.getContext('2d')?.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 512, 512);
  bitmap.close();
  const webp = canvas.toDataURL('image/webp', 0.88);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

/**
 * The first-run guide: what a new owner needs before the first conversation,
 * one screen at a time. Every step can be skipped, and everything in it can be
 * changed later from the menu or the agent's profile.
 */
export function Setup({
  state,
  agentId,
  avatar,
  request,
  onAvatar,
  onDone,
}: {
  state: SystemState;
  agentId: string;
  avatar: string;
  request: Request;
  onAvatar: (avatar: string) => void;
  onDone: (next: SystemState, firstMessage?: string) => void;
}) {
  const [step, setStep] = useState<Step>(() => {
    const saved = sessionStorage.getItem(PROGRESS) as Step | null;
    return saved && STEPS.includes(saved) ? saved : 'welcome';
  });
  const [systemName, setSystemName] = useState(state.systemName);
  const [agentName, setAgentName] = useState(state.agentName);
  const [emoji, setEmoji] = useState('');
  const [tone, setTone] = useState<Tone>('warm');
  const [callMe, setCallMe] = useState('');
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [modelsReady, setModelsReady] = useState<string[] | null>(null);
  const [connectMore, setConnectMore] = useState(false);
  // The phone step's own copy of the system state (switching phones on changes it).
  const [phoneState, setPhoneState] = useState<SystemState>(state);
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches);
  const [theme, setTheme] = useState<Theme>(prefs().theme);
  const picker = useRef<HTMLInputElement>(null);
  const names = { ...state, systemName, agentName };
  const index = STEPS.indexOf(step);

  useEffect(() => sessionStorage.setItem(PROGRESS, step), [step]);
  // Run again from the menu: start from what was saved (to correct it), not from blank.
  const preloaded = useRef(false);
  useEffect(() => {
    if (preloaded.current) return;
    preloaded.current = true;
    const read = (name: string) =>
      request<{ file?: { content?: string } }>('agents.files.get', { agentId, name })
        .then((r) => r.file?.content ?? '')
        .catch(() => '');
    void Promise.all([read('SOUL.md'), read('USER.md'), read('IDENTITY.md')]).then(([soul, user, identity]) => {
      const before = previousAnswers({ soul, user }, toneTextsAll);
      const savedEmoji = identityValue(identity, 'Emoji');
      // Only fill what the owner has not started typing in the meantime.
      if (before.tone) setTone(before.tone as Tone);
      if (before.callMe) setCallMe((now) => now || before.callMe);
      if (before.about) setAbout((now) => now || before.about);
      if (savedEmoji) setEmoji((now) => now || savedEmoji);
    });
  }, [agentId, request]);
  useEffect(() => {
    const keep = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const done = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', keep);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', keep);
      window.removeEventListener('appinstalled', done);
    };
  }, []);
  const [modelsTick, setModelsTick] = useState(0);
  useEffect(() => {
    if (step !== 'models') return;
    request<{ models?: Array<Record<string, unknown>> }>('models.list', {})
      .then((list) =>
        setModelsReady(
          (list.models ?? [])
            .filter((m) => m.available !== false && Array.isArray(m.tags) && (m.tags as unknown[]).map(String).includes('configured'))
            .map((m) => String(m.name ?? m.id)),
        ),
      )
      .catch(() => setModelsReady([]));
  }, [step, request, modelsTick]);

  const go = (next: Step) => {
    setError('');
    setStep(next);
    window.scrollTo(0, 0);
  };
  const next = () => go(STEPS[Math.min(index + 1, STEPS.length - 1)]!);
  const back = () => go(STEPS[Math.max(index - 1, 0)]!);
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      next();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveAgent = () =>
    attempt(async () => {
      const name = agentName.trim() || state.agentName;
      await request('agents.update', { agentId, name, ...(emoji.trim() ? { emoji: emoji.trim() } : {}) });
      await saveNames({ systemName: systemName.trim() || state.systemName, agentName: name });
    });
  const savePersonality = () =>
    attempt(async () => {
      const soul = await request<{ file?: { content?: string } }>('agents.files.get', { agentId, name: 'SOUL.md' }).catch(() => ({ file: { content: '' } }));
      const soulNow = soul.file?.content ?? '';
      await request('agents.files.set', {
        agentId,
        name: 'SOUL.md',
        content: withBlock(lacksBody(soulNow) ? `${FARO_SOUL}\n${soulNow.trim()}` : soulNow, `## How the owner asked me to be (Faro setup)\n\n${t.setupToneText[tone]}`),
      });
      const identity = await request<{ file?: { content?: string } }>('agents.files.get', { agentId, name: 'IDENTITY.md' }).catch(() => ({ file: { content: '' } }));
      await request('agents.files.set', {
        agentId,
        name: 'IDENTITY.md',
        content: identityFile(identity.file?.content ?? '', {
          name: agentName.trim() || state.agentName,
          emoji: emoji.trim(),
          character: t.setupToneText[tone],
          vibe: `${t.setupTones[tone].title} (${t.setupTones[tone].hint.toLowerCase()})`,
          voice: t.setupIdentityVoice,
        }),
      });
      const lines = [
        callMe.trim() && `- Call them: ${callMe.trim()}`,
        `- Language: ${lang === 'es' ? 'Spanish' : 'English'} (answer in the language they write in)`,
        `- Time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
        about.trim() && `- In their words: ${about.trim().replace(/\n+/g, ' ')}`,
      ].filter(Boolean);
      const user = await request<{ file?: { content?: string } }>('agents.files.get', { agentId, name: 'USER.md' }).catch(() => ({ file: { content: '' } }));
      await request('agents.files.set', { agentId, name: 'USER.md', content: withBlock(user.file?.content ?? '', `## The owner (Faro setup)\n\n${lines.join('\n')}`) });
    });
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await request('agents.update', { agentId, avatar: await squareImage(file) });
      const fresh = await request<{ avatar?: string }>('agent.identity.get', { agentId });
      if (fresh.avatar) onAvatar(fresh.avatar);
    } catch {
      setError(t.profileBadImage);
    } finally {
      setBusy(false);
    }
  };
  const finish = async (firstMessage?: string) => {
    setBusy(true);
    try {
      const saved = await saveNames({ setupDone: true });
      sessionStorage.removeItem(PROGRESS);
      onDone({ ...names, ...saved }, firstMessage);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const agent = agentName.trim() || state.agentName;
  return (
    <div className="setup" role="dialog" aria-modal="true" aria-label={t.setupTitle}>
      <div className="setup-glow" aria-hidden="true" />
      <header className="setup-head">
        <div className="setup-dots" aria-label={fill(t.setupStep, { n: index + 1, total: STEPS.length })}>
          {STEPS.map((s, i) => (
            <span key={s} className={i < index ? 'done' : i === index ? 'on' : ''} />
          ))}
        </div>
        {step !== 'done' && (
          <button type="button" className="setup-skip" onClick={() => void finish()} disabled={busy}>
            {t.setupLater}
          </button>
        )}
      </header>

      <main className="setup-body" key={step}>
        {step === 'welcome' && (
          <>
            <Orb avatar={avatar} className="online huge working" />
            <h1>{fill(t.setupWelcome, { system: systemName || state.systemName })}</h1>
            <p className="setup-lead">{t.setupWelcomeLead}</p>
            <fieldset className="setup-choice">
              <legend>{t.setupLanguage}</legend>
              {(['auto', 'es', 'en'] as LanguageChoice[]).map((choice) => (
                <button key={choice} type="button" className={languageChoice() === choice ? 'on' : ''} onClick={() => languageChoice() !== choice && setLanguageChoice(choice)}>
                  {t.setupLanguages[choice]}
                </button>
              ))}
            </fieldset>
            <fieldset className="setup-choice">
              <legend>{t.setupTheme}</legend>
              {(['auto', 'light', 'dark'] as Theme[]).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className={theme === choice ? 'on' : ''}
                  onClick={() => {
                    setPrefs({ theme: choice });
                    setTheme(choice);
                  }}
                >
                  {t.setupThemes[choice]}
                </button>
              ))}
            </fieldset>
            <label className="setup-field">
              <span>{t.setupSystemName}</span>
              <input value={systemName} maxLength={40} onChange={(e) => setSystemName(e.target.value)} />
            </label>
          </>
        )}

        {step === 'agent' && (
          <>
            <button type="button" className="profile-avatar" onClick={() => picker.current?.click()} disabled={busy} aria-label={t.profileUpload}>
              <Orb avatar={avatar} className={`online huge${busy ? ' working' : ''}`} />
              <span className="profile-avatar-edit" aria-hidden="true">✎</span>
            </button>
            <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
            <h1>{t.setupAgentTitle}</h1>
            <p className="setup-lead">{t.setupAgentLead}</p>
            <label className="setup-field">
              <span>{t.profileName}</span>
              <input value={agentName} maxLength={40} onChange={(e) => setAgentName(e.target.value)} placeholder="Lumen" />
            </label>
            <div className="setup-field">
              <label htmlFor="setup-emoji">{t.profileEmoji}</label>
              <input id="setup-emoji" value={emoji} maxLength={16} onChange={(e) => setEmoji(e.target.value)} placeholder="🦊 🌙 ⚡ 🧭" />
              <EmojiPicker value={emoji} onPick={setEmoji} />
            </div>
            <p className="muted small">{t.setupAgentLater}</p>
          </>
        )}

        {step === 'personality' && (
          <>
            <h1>{fill(t.setupPersonalityTitle, { agent })}</h1>
            <p className="setup-lead">{fill(t.setupPersonalityLead, { agent })}</p>
            <div className="setup-tones">
              {TONES.map((choice) => (
                <button key={choice} type="button" className={tone === choice ? 'on' : ''} onClick={() => setTone(choice)}>
                  <strong>{t.setupTones[choice].title}</strong>
                  <span>{t.setupTones[choice].hint}</span>
                </button>
              ))}
            </div>
            <label className="setup-field">
              <span>{fill(t.setupCallMe, { agent })}</span>
              <input value={callMe} maxLength={60} onChange={(e) => setCallMe(e.target.value)} />
            </label>
            <label className="setup-field">
              <span>{fill(t.setupAbout, { agent })}</span>
              <textarea rows={4} value={about} maxLength={800} onChange={(e) => setAbout(e.target.value)} placeholder={t.setupAboutHint} />
            </label>
          </>
        )}

        {step === 'models' && (
          <>
            <h1>{fill(t.setupModelsTitle, { agent })}</h1>
            <p className="setup-lead">{fill(t.setupModelsLead, { agent })}</p>
            <FamilyAiCard agent={agent} onUsed={() => setModelsTick((n) => n + 1)} />
            {modelsReady === null && <p className="muted">{t.loading}</p>}
            {modelsReady && modelsReady.length > 0 && (
              <div className="setup-ok">
                <strong>✓ {fill(t.setupModelsReady, { agent })}</strong>
                <span className="muted small">{modelsReady.slice(0, 4).join(' · ')}</span>
              </div>
            )}
            {modelsReady && modelsReady.length > 0 && !connectMore && (
              <button type="button" className="desk-toggle setup-link" onClick={() => setConnectMore(true)}>
                {t.connectAnother}
              </button>
            )}
            {modelsReady && (modelsReady.length === 0 || connectMore) && (
              <ConnectAI
                request={request}
                agentId={agentId}
                agent={agent}
                onConnected={(models) => {
                  setModelsReady(models);
                  setConnectMore(false);
                }}
              />
            )}
          </>
        )}

        {step === 'phone' && (
          <>
            <h1>{t.setupPhoneTitle}</h1>
            {/* Android: Faro Phone, connected with one scan (it installs and links itself). */}
            {!/iPhone|iPad/i.test(navigator.userAgent) && (
              <div className="setup-faro-phone">
                <FaroPhoneCard state={phoneState} onState={setPhoneState} onError={(cause) => setError(cause instanceof Error ? cause.message : String(cause))} />
              </div>
            )}
            <p className="setup-lead">{t.setupPhoneLead}</p>
            {installed ? (
              <div className="setup-ok">
                <strong>✓ {t.setupPhoneInstalled}</strong>
              </div>
            ) : install ? (
              <button
                type="button"
                className="desk-write setup-link"
                onClick={() => {
                  void install.prompt();
                  setInstall(null);
                }}
              >
                {t.setupPhoneInstall}
              </button>
            ) : (
              <ul className="setup-steps">
                <li>{t.setupPhoneAndroid}</li>
                <li>{t.setupPhoneIphone}</li>
              </ul>
            )}
            <p className="muted small">{t.setupPhoneDevices}</p>
          </>
        )}

        {step === 'done' && (
          <>
            <Orb avatar={avatar} className="online huge speaking" />
            <h1>{fill(t.setupDoneTitle, { agent })}</h1>
            <p className="setup-lead">{t.setupDoneLead}</p>
            <div className="setup-starters">
              {t.setupStarters.map((starter) => (
                <button key={starter} type="button" onClick={() => void finish(fill(starter, { agent }))} disabled={busy}>
                  {fill(starter, { agent })}
                </button>
              ))}
            </div>
          </>
        )}
        {error && <p className="conv-error">{error}</p>}
      </main>

      <footer className="setup-foot">
        {index > 0 && step !== 'done' ? (
          <button type="button" className="desk-toggle" onClick={back} disabled={busy}>
            {t.setupBack}
          </button>
        ) : (
          <span />
        )}
        {step === 'welcome' && (
          <button type="button" className="desk-write" onClick={() => void attempt(async () => void (await saveNames({ systemName: systemName.trim() || state.systemName })))} disabled={busy}>
            {t.setupStart}
          </button>
        )}
        {step === 'agent' && (
          <button type="button" className="desk-write" onClick={() => void saveAgent()} disabled={busy}>
            {busy ? t.profileSaving : t.setupNext}
          </button>
        )}
        {step === 'personality' && (
          <button type="button" className="desk-write" onClick={() => void savePersonality()} disabled={busy}>
            {busy ? t.profileSaving : t.setupNext}
          </button>
        )}
        {(step === 'models' || step === 'phone') && (
          <button type="button" className="desk-write" onClick={next} disabled={busy}>
            {t.setupNext}
          </button>
        )}
        {step === 'done' && (
          <button type="button" className="desk-write" onClick={() => void finish()} disabled={busy}>
            {t.setupFinish}
          </button>
        )}
      </footer>
    </div>
  );
}
