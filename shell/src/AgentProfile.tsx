import { useFocusTrap, useLayer } from './layers.ts';
import { AgentShortcutButton } from './agent-shortcut.tsx';
import { setAgentModel } from './model-backup.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { useEffect, useRef, useState } from 'react';
import { makeAvatar, saveNames } from './api.ts';
import type { SystemState } from './api.ts';
import { ConnectAI } from './ConnectAI.tsx';
import { fill, t, errorText } from './i18n.ts';
import { Orb } from './Orb.tsx';

type Request = <T>(method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>;

interface Identity {
  name: string;
  emoji: string;
  avatar: string;
  model: string;
}

/** A picture made square and small enough to store with the agent: 512 pixels, WebP when the browser can. */
async function squareImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 512, 512);
  bitmap.close();
  const webp = canvas.toDataURL('image/webp', 0.88);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

/**
 * Who the agent is, at a tap on its picture: its name, picture and emoji, its
 * main model, and the way to its personality, voice and dreams. Changes go to
 * the engine (so every surface sees them) and to Faro.
 */
export function AgentProfile({
  state,
  agentId,
  avatar,
  request,
  onClose,
  onChanged,
  onOpenSheet,
  models,
  onModelsChanged,
  startConnecting,
}: {
  onModelsChanged?: () => void;
  /** Opened from the key vault's "AI accounts" button: go straight to connecting. */
  startConnecting?: boolean;
  models: Array<{ value: string; label: string }>;
  state: SystemState;
  agentId: string;
  avatar: string;
  request: Request;
  onClose: () => void;
  onChanged: (next: { avatar?: string; agentName?: string }) => void;
  onOpenSheet: (tab: 'identity' | 'dreams') => void;
}) {
  const [identity, setIdentity] = useState<Identity>({ name: state.agentName, emoji: '', avatar, model: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [prompt, setPrompt] = useState('');
  const [creating, setCreating] = useState(false);
  const [connecting, setConnecting] = useState(!!startConnecting);
  const picker = useRef<HTMLInputElement>(null);
  const admin = state.admin;

  useEffect(() => {
    request<{ agents?: Array<{ id: string; identity?: { emoji?: string }; model?: { primary?: string } }> }>('agents.list', {})
      .then((list) => {
        const mine = list.agents?.find((a) => a.id === agentId);
        setIdentity((now) => ({ ...now, emoji: mine?.identity?.emoji ?? '', model: mine?.model?.primary ?? '' }));
      })
      .catch(() => undefined);
  }, [agentId, request]);

  // Escape closes this only when it is the layer on top (never the one under an approval).
  const box = useRef<HTMLElement>(null);
  useFocusTrap(box, true);
  useLayer(true, onClose);

  const update = async (what: string, params: Record<string, unknown>) => {
    setBusy(what);
    setError('');
    try {
      await request('agents.update', { agentId, ...params });
      const fresh = await request<{ avatar?: string }>('agent.identity.get', { agentId }).catch(() => ({ avatar: undefined }));
      if (fresh.avatar !== undefined) onChanged({ avatar: fresh.avatar });
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy('');
    }
  };

  const saveName = async () => {
    const name = identity.name.trim();
    if (!name || name === state.agentName) return;
    if (await update('name', { name })) {
      const saved = await saveNames({ agentName: name }).catch((e: unknown) => {
        setError(errorText(e));
        return null;
      });
      if (saved) onChanged({ agentName: saved.agentName });
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      await update('avatar', { avatar: await squareImage(file) });
    } catch {
      setError(t.profileBadImage);
    }
  };
  const create = async () => {
    if (!prompt.trim()) return;
    setBusy('generate');
    setError('');
    try {
      // Faro draws it with the image keys in the vault (the engine cannot in every version); the
      // engine's own way is tried only when Faro has no image key.
      let made = '';
      try {
        const { image } = await makeAvatar(prompt.trim());
        // Read straight from the data: URL (the page's security policy does not let fetch() open one).
        const [head = '', b64 = ''] = image.split(',', 2);
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: /^data:([^;]+)/.exec(head)?.[1] ?? 'image/png' });
        made = await squareImage(new File([blob], 'avatar', { type: blob.type || 'image/png' }));
      } catch (e) {
        if (!(e instanceof Error) || !/Key vault/i.test(e.message)) throw e;
        try {
          await request('agents.avatar.generate', { agentId, prompt: prompt.trim() });
        } catch {
          throw e;
        }
      }
      if (made) await request('agents.update', { agentId, avatar: made });
      const fresh = await request<{ avatar?: string }>('agent.identity.get', { agentId });
      if (fresh.avatar) onChanged({ avatar: fresh.avatar });
      setCreating(false);
      setPrompt('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="profile-backdrop" onClick={onClose} role="presentation">
      <section ref={box} className="profile" role="dialog" aria-modal="true" aria-label={fill(t.profileTitle, { agent: state.agentName })} onClick={(event) => event.stopPropagation()}>
        <span className="profile-grip" aria-hidden="true" />
        <button type="button" className="profile-close" onClick={onClose} aria-label={t.viewerClose}>
          ×
        </button>
        <div className="profile-hero">
          <button type="button" className="profile-avatar" onClick={() => admin && picker.current?.click()} disabled={!admin || busy === 'avatar'} aria-label={t.profileUpload}>
            <Orb avatar={avatar} className={`online huge${busy === 'avatar' || busy === 'generate' ? ' working' : ''}`} />
            {admin && <span className="profile-avatar-edit" aria-hidden="true">✎</span>}
          </button>
          <h2>
            {identity.emoji && <span className="profile-emoji">{identity.emoji} </span>}
            {state.agentName}
          </h2>
          <p className="muted small">{fill(t.profileSubtitle, { system: state.systemName })}</p>
        </div>
        <AgentShortcutButton agent={state.agentName} avatar={avatar} />

        <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => void upload(event.target.files?.[0])} />
        {error && <p className="conv-error">{error}</p>}

        {admin && (
          <>
            <div className="profile-actions">
              <button type="button" className="desk-toggle" onClick={() => picker.current?.click()} disabled={!!busy}>
                {busy === 'avatar' ? t.profileSaving : t.profileUpload}
              </button>
              <button type="button" className="desk-toggle" onClick={() => setCreating(!creating)} disabled={!!busy}>
                ✨ {t.profileCreate}
              </button>
            </div>
            {creating && (
              <form
                className="profile-create"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t.profileCreateHint} />
                <button type="submit" className="desk-write" disabled={!prompt.trim() || busy === 'generate'}>
                  {busy === 'generate' ? t.profileCreating : t.profileCreateGo}
                </button>
              </form>
            )}

            <label className="profile-field">
              <span>{t.profileName}</span>
              <span className="profile-inline">
                <input value={identity.name} maxLength={40} onChange={(e) => setIdentity({ ...identity, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void saveName()} />
                <button type="button" className="desk-toggle" onClick={() => void saveName()} disabled={busy === 'name' || !identity.name.trim() || identity.name.trim() === state.agentName}>
                  {busy === 'name' ? t.profileSaving : t.profileSave}
                </button>
              </span>
            </label>

            <label className="profile-field">
              <span>{t.profileEmoji}</span>
              <span className="profile-inline">
                <input value={identity.emoji} maxLength={16} onChange={(e) => setIdentity({ ...identity, emoji: e.target.value })} placeholder="🦊" />
                <button type="button" className="desk-toggle" onClick={() => void update('emoji', { emoji: identity.emoji.trim() })} disabled={busy === 'emoji'}>
                  {busy === 'emoji' ? t.profileSaving : t.profileSave}
                </button>
              </span>
            </label>
            <EmojiPicker value={identity.emoji} onPick={(emoji) => setIdentity({ ...identity, emoji })} />

            {models.length > 0 && (
              <label className="profile-field">
                <span>{t.profileModel}</span>
                <select
                  value={identity.model}
                  disabled={busy === 'model'}
                  onChange={(event) => {
                    const model = event.target.value;
                    setIdentity({ ...identity, model });
                    // The one way to change the model: every conversation, the helpers and the backups
                    // follow (agents.update alone left the chat and calls on the old one).
                    setBusy('model');
                    setError('');
                    void setAgentModel(request as never, agentId, model, models.map((m) => m.value))
                      .catch((e: unknown) => setError(errorText(e)))
                      .finally(() => setBusy(''));
                  }}
                >
                  {identity.model && !models.some((m) => m.value === identity.model) && <option value={identity.model}>{identity.model}</option>}
                  {models.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <small className="muted">{t.profileModelHint}</small>
              </label>
            )}

            {/* AI accounts: ChatGPT or Claude (Pro/Max) sign-in, or a key, also after the first setup. */}
            <div className="profile-field">
              <span>{t.profileAccounts}</span>
              {connecting ? (
                <ConnectAI
                  request={request}
                  agentId={agentId}
                  agent={state.agentName}
                  onConnected={() => {
                    setConnecting(false);
                    onModelsChanged?.();
                    void request<{ agents?: Array<{ id: string; model?: { primary?: string } }> }>('agents.list', {}).then((list) => {
                      const mine = list.agents?.find((a) => a.id === agentId);
                      setIdentity((now) => ({ ...now, model: mine?.model?.primary ?? now.model }));
                    }, () => undefined);
                  }}
                />
              ) : (
                <button type="button" className="desk-toggle" onClick={() => setConnecting(true)}>
                  {t.connectAnother}
                </button>
              )}
              <small className="muted">{t.profileAccountsHint}</small>
            </div>
          </>
        )}

        <nav className="profile-links">
          <button type="button" onClick={() => onOpenSheet('identity')}>
            <strong>{t.profilePersonality}</strong>
            <span className="muted small">{fill(t.profilePersonalityHint, { agent: state.agentName })}</span>
          </button>
          <button type="button" onClick={() => onOpenSheet('dreams')}>
            <strong>{t.agentTabs.dreams}</strong>
            <span className="muted small">{fill(t.dreamsIntro, { agent: state.agentName })}</span>
          </button>
          {admin && (
            <a href="/faro/?section=voice">
              <strong>{t.voiceSettings}</strong>
              <span className="muted small">{fill(t.voiceSettingsHint, { agent: state.agentName })}</span>
            </a>
          )}
        </nav>
      </section>
    </div>
  );
}
