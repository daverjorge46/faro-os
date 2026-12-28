import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Gateway } from './gateway.ts';
import { familyNotes, familyPatch, normalNumber, readFamily, type Family, type FamilyMember } from './family.ts';
import { withBlock } from './setup-block.ts';
import { fill, t } from './i18n.ts';
import { WhatsAppLink } from './whatsapp-link.tsx';

type Raw = Record<string, unknown>;

/**
 * Who may talk with the agent on the owner's WhatsApp: the owner, and the family listed here
 * (name, number, a note such as "my mother"). Each of them gets a conversation of their own; the
 * agent answers them only when they call it by name, and writes to them only when the owner asks.
 * Everyone else is never answered. All of it is the engine's own configuration.
 */
export function FamilySection({ agentName, onError }: { agentName: string; onError: (error: unknown) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [family, setFamily] = useState<Family | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [draft, setDraft] = useState<FamilyMember>({ name: '', number: '', note: '' });

  useEffect(() => {
    const gw = new Gateway({
      onStatus: () => undefined,
      onEvent: () => undefined,
      onReady: () => {
        gw.request<{ config?: Raw }>('config.get', {})
          .then((result) => {
            const now = readFamily(result.config ?? {});
            setFamily((existing) => existing ?? now);
            setSaved((existing) => existing || JSON.stringify(now));
          })
          .catch(onError);
      },
    });
    gateway.current = gw;
    gw.start();
    return () => gw.stop();
  }, [onError]);

  if (!family) return <p className="muted">{t.loading}</p>;
  const changed = JSON.stringify(family) !== saved;

  const save = async () => {
    const gw = gateway.current;
    if (!gw) throw new Error('offline');
    const owner = normalNumber(family.owner);
    if (!owner) throw new Error(t.familyNeedOwner);
    const clean: Family = { owner, members: family.members.filter((m) => normalNumber(m.number)).map((m) => ({ ...m, number: normalNumber(m.number) })) };
    const agents = await gw.request<{ defaultId?: string; agents?: Array<{ id?: string }> }>('agents.list', {});
    const agentId = agents.defaultId ?? agents.agents?.[0]?.id ?? 'main';
    // The engine only takes a change made against the configuration as it is now.
    const current = await gw.request<{ hash?: string; config?: Raw }>('config.get', {});
    await gw.request('config.patch', {
      raw: JSON.stringify(familyPatch(current.config ?? {}, clean, agentId, agentName)),
      // The list of who may write, and the routes, are replaced on purpose (someone removed is removed).
      replacePaths: ['channels.whatsapp.allowFrom', 'bindings'],
      ...(current.hash ? { baseHash: current.hash } : {}),
    });
    // What the agent keeps in mind in every conversation: who they are, and not to write to them unasked.
    const user = await gw.request<{ file?: { content?: string } }>('agents.files.get', { agentId, name: 'USER.md' }).catch(() => ({ file: { content: '' } }));
    await gw.request('agents.files.set', { agentId, name: 'USER.md', content: withBlock(user.file?.content ?? '', familyNotes(clean), 'family') });
    setFamily(clean);
    setSaved(JSON.stringify(clean));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onError('');
    save()
      .then(() => {
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const add = () => {
    const number = normalNumber(draft.number);
    if (!number) return onError(t.familyBadNumber);
    if (number === normalNumber(family.owner) || family.members.some((m) => m.number === number)) return onError(t.familyTwice);
    onError('');
    setFamily({ ...family, members: [...family.members, { name: draft.name.trim(), number, note: draft.note.trim() }] });
    setDraft({ name: '', number: '', note: '' });
  };
  const edit = (index: number, change: Partial<FamilyMember>) => setFamily({ ...family, members: family.members.map((m, i) => (i === index ? { ...m, ...change } : m)) });
  const remove = (index: number) => {
    const who = family.members[index]!;
    if (!confirm(fill(t.familyRemoveConfirm, { name: who.name || who.number }))) return;
    setFamily({ ...family, members: family.members.filter((_, i) => i !== index) });
  };

  return (
    <section>
      <WhatsAppLink gateway={gateway} agent={agentName} onError={onError} />
      <p className="muted small">{fill(t.familyIntro, { agent: agentName })}</p>
      <ul className="family-rules small">
        <li>{fill(t.familyRuleNamed, { agent: agentName })}</li>
        <li>{fill(t.familyRuleNever, { agent: agentName })}</li>
        <li>{t.familyRuleOthers}</li>
        <li>{t.familyRulePrivate}</li>
      </ul>
      <form className="settings" onSubmit={submit}>
        <label>
          <span>{t.familyOwner}</span>
          <input type="tel" value={family.owner} onChange={(e) => setFamily({ ...family, owner: e.target.value })} placeholder="+1 786 000 0000" autoComplete="off" />
        </label>

        <h3 className="family-title">{t.familyPeople}</h3>
        {family.members.length === 0 && <p className="muted small">{t.familyEmpty}</p>}
        <ul className="family-list">
          {family.members.map((member, index) => (
            <li key={member.number} className="family-person">
              <div className="family-row">
                <input value={member.name} onChange={(e) => edit(index, { name: e.target.value })} placeholder={t.familyName} aria-label={t.familyName} />
                <span className="muted small family-number">{member.number}</span>
              </div>
              <input value={member.note} onChange={(e) => edit(index, { note: e.target.value })} placeholder={t.familyNote} aria-label={t.familyNote} />
              <button type="button" className="link danger" onClick={() => remove(index)}>
                {t.remove}
              </button>
            </li>
          ))}
        </ul>

        <fieldset className="family-add">
          <legend>{t.familyAdd}</legend>
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={t.familyName} aria-label={t.familyName} />
          <input type="tel" value={draft.number} onChange={(e) => setDraft({ ...draft, number: e.target.value })} placeholder={t.familyNumber} aria-label={t.familyNumber} autoComplete="off" />
          <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder={t.familyNote} aria-label={t.familyNote} />
          <button type="button" className="button quiet" onClick={add} disabled={!draft.number.trim()}>
            {t.familyAddButton}
          </button>
        </fieldset>

        <button className="button" type="submit" disabled={busy || !changed}>
          {done ? t.saved : busy ? t.saving : t.save}
        </button>
      </form>
    </section>
  );
}
