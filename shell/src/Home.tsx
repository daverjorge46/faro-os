import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { logout } from './api.ts';
import type { SystemState } from './api.ts';
import { Beacon } from './Beacon.tsx';
import { fill, t } from './i18n.ts';
import { Models } from './Models.tsx';
import { Panel } from './Panel.tsx';
import type { PanelSection } from './Panel.tsx';
import { RootApproval } from './RootApproval.tsx';
import { useRoot } from './useRoot.ts';
import { useUpdate } from './useUpdate.ts';
import { useVoice } from './useVoice.ts';
import { useAgent } from './useAgent.ts';
import type { ChatMessage, RunPhase } from './useAgent.ts';

marked.setOptions({ gfm: true, breaks: true });

const Markdown = memo(function Markdown({ text }: { text: string }) {
  // Agent output is untrusted: it can quote any web page or file. Sanitize before it touches the DOM.
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
});

function Message({ message }: { message: ChatMessage }) {
  if (message.role === 'user') return <div className="message user">{message.text}</div>;
  if (message.role === 'notice') return <div className="message notice">{message.text}</div>;
  return (
    <div className={`message assistant${message.error ? ' has-error' : ''}`}>
      <Markdown text={message.text} />
      {message.streaming && <span className="caret" aria-hidden="true" />}
    </div>
  );
}

function phaseLabel(phase: RunPhase): string {
  if (phase === 'preparing') return t.phasePreparing;
  if (phase === 'model') return t.phaseModel;
  return t.thinking;
}

export function Home({
  state,
  onStateChange,
  onSignedOut,
}: {
  state: SystemState;
  onStateChange: (next: SystemState) => void;
  onSignedOut: () => void;
}) {
  const { status, messages, phase, activity, send, stop, reset, request } = useAgent(onSignedOut, state.agentName);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [hasModel, setHasModel] = useState(true);
  const { root, setRoot, refresh: refreshRoot } = useRoot();
  const [draft, setDraft] = useState('');
  const voice = useVoice({ messages, phase, send, stop, setDraft, request });
  const talking = voice.state !== 'off';
  const [panelOpen, setPanelOpen] = useState<PanelSection | null>(null);
  const { update, setUpdate } = useUpdate();
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const busy = phase !== 'idle';
  const online = status === 'online';

  // Without a connected account the agent cannot answer; say so before the first message fails.
  useEffect(() => {
    if (status !== 'online' || modelsOpen) return;
    request<{ models?: { available?: boolean }[] }>('models.list')
      .then((list) => setHasModel((list.models ?? []).some((m) => m.available !== false)))
      .catch(() => undefined);
  }, [status, modelsOpen, request]);

  // Follow the answer as it streams, unless the reader scrolled up to look at something.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages, phase]);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  const submit = (text: string) => {
    if (!online || busy || !text.trim()) return;
    pinned.current = true;
    send(text);
    setDraft('');
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(draft);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a keyboard; on touch screens Enter is a newline and the button sends.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) {
      event.preventDefault();
      submit(draft);
    }
  };

  const signOut = () => {
    void logout().finally(onSignedOut);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Beacon size="small" phase={phase} />
          <div>
            <strong>{state.agentName}</strong>
            <span className={`status status-${status}`}>
              {busy ? (activity ? fill(t.usingTool, { tool: activity }) : phaseLabel(phase)) : status === 'online' ? t.online : status === 'connecting' ? t.connecting : t.offline}
            </span>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="icon-button" onClick={reset} disabled={!online || busy || messages.length === 0} title={t.newConversation} aria-label={t.newConversation}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button className="icon-button" onClick={() => setPanelOpen('menu')} title={t.menu} aria-label={t.menu}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
        </div>
      </header>

      {update?.available && !update.updating && !updateDismissed && (
        <div className="banner" role="status">
          <span>{fill(t.updateBanner, { system: state.systemName })}</span>
          <button className="link" onClick={() => setPanelOpen('update')}>
            {t.updateView}
          </button>
          <button className="icon-button" onClick={() => setUpdateDismissed(true)} aria-label={t.close} title={t.close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      )}
      {update?.updating && (
        <div className="banner" role="status">
          <span>{t.updating}</span>
        </div>
      )}

      <div
        className="conversation"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {messages.length === 0 ? (
          <div className="empty">
            <Beacon phase={phase} />
            <h1>{fill(t.greeting, { agent: state.agentName })}</h1>
            <p className="muted">{t.greetingBody}</p>
            {!hasModel && (
              <button className="button primary" onClick={() => setModelsOpen(true)}>
                {fill(t.needsAccount, { agent: state.agentName })}
              </button>
            )}
            <div className="suggestions">
              {t.suggestions.map((suggestion) => (
                <button key={suggestion} className="chip" disabled={!online || busy} onClick={() => submit(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="thread" aria-live="polite">
            {messages.map((message) => (
              <Message key={message.id} message={message} />
            ))}
            {busy && phase !== 'answering' && (
              <div className="message assistant pending">
                <Beacon size="small" phase={phase} />
                <span className="muted">{activity ? fill(t.usingTool, { tool: activity }) : phaseLabel(phase)}…</span>
              </div>
            )}
          </div>
        )}
      </div>

      {talking ? (
        <div className="voice-stage">
          <button
            className="voice-orb"
            onClick={voice.interrupt}
            disabled={voice.state === 'listening'}
            aria-label={voice.state === 'listening' ? t.voiceListening : fill(t.voiceSpeaking, { agent: state.agentName })}
          >
            <Beacon phase={voice.state === 'listening' ? 'listening' : voice.state === 'speaking' ? 'answering' : phase === 'idle' ? 'preparing' : phase} />
          </button>
          <p className="voice-label" role="status">
            {voice.state === 'listening'
              ? t.voiceListening
              : fill(voice.state === 'speaking' ? t.voiceSpeaking : t.voiceThinking, { agent: state.agentName })}
          </p>
          <p className="voice-interim">{voice.interim}</p>
          <div className="voice-controls">
            <button className="lang-chip" onClick={voice.toggleLanguage} disabled={voice.state !== 'listening'} aria-label={t.voiceLanguage} title={t.voiceLanguage}>
              {voice.language.slice(0, 2).toUpperCase()}
            </button>
            <button className="button" onClick={voice.end}>
              {t.voiceEnd}
            </button>
          </div>
        </div>
      ) : (
        <form className="composer" onSubmit={onSubmit}>
          <textarea
            ref={input}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={fill(t.composer, { agent: state.agentName })}
            aria-label={fill(t.composer, { agent: state.agentName })}
          />
          {voice.canListen && !busy && (
            <>
              {!draft.trim() && (
                <button type="button" className="lang-chip" onClick={voice.toggleLanguage} aria-label={t.voiceLanguage} title={t.voiceLanguage}>
                  {voice.language.slice(0, 2).toUpperCase()}
                </button>
              )}
              <button type="button" className={`send mic${voice.dictating ? ' live' : ''}`} onClick={voice.dictate} aria-label={t.voiceDictate} title={t.voiceDictate} aria-pressed={voice.dictating}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              </button>
              {!draft.trim() && (
                <button type="button" className="send mic" onClick={voice.start} disabled={!online} aria-label={fill(t.voiceStart, { agent: state.agentName })} title={fill(t.voiceStart, { agent: state.agentName })}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" /></svg>
                </button>
              )}
            </>
          )}
          {busy ? (
            <button type="button" className="send stop" onClick={stop} aria-label={t.stop} title={t.stop}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /></svg>
            </button>
          ) : (
            <button type="submit" className="send" disabled={!online || !draft.trim()} aria-label={t.send} title={t.send}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
          )}
        </form>
      )}
      {voice.error && !talking && <p className="form-error" role="alert">{voice.error}</p>}

      {panelOpen && (
        <Panel
          initialSection={panelOpen}
          request={request}
          state={state}
          root={root}
          update={update}
          onRootChange={setRoot}
          onUpdateChange={setUpdate}
          onStateChange={onStateChange}
          onOpenModels={() => {
            setPanelOpen(null);
            setModelsOpen(true);
          }}
          onClose={() => setPanelOpen(null)}
          onSignOut={signOut}
        />
      )}
      {modelsOpen && <Models agentName={state.agentName} request={request} onClose={() => setModelsOpen(false)} />}
      <RootApproval requests={root?.pending ?? []} agentName={state.agentName} onAnswered={refreshRoot} />
    </div>
  );
}
