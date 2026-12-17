import { useEffect, useState } from 'react';
import { type FamilyFace, familyFaces, look, saveFamilyFaces, startEye, stopEye } from './face-family.ts';
import { fill, t } from './i18n.ts';

/**
 * The family the animated screen recognises (Faro Phone, options → Family): each person with a
 * few looks at the camera, whether they are a child, and how to be with them. One plain consent to
 * start; everything stays on this phone.
 */
export function FamilyPanel({ agent, onClose, onChange, embedded = false }: { agent: string; onClose?: () => void; onChange?: () => void; embedded?: boolean }) {
  // The camera that recognises them is the phone's: added from Faro Phone only.
  const onPhone = 'FaroPhone' in window;
  const [people, setPeople] = useState<FamilyFace[]>(() => familyFaces());
  const [consent, setConsent] = useState(() => {
    try {
      return localStorage.getItem('faro.family.consent') === '1';
    } catch {
      return false;
    }
  });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [minor, setMinor] = useState(false);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<'' | 'looking' | 'done' | 'failed'>('');
  const [taken, setTaken] = useState(0);

  const store = (next: FamilyFace[]) => {
    setPeople(next);
    saveFamilyFaces(next);
    onChange?.();
    window.dispatchEvent(new Event('faro:family'));
  };
  const accept = () => {
    try {
      localStorage.setItem('faro.family.consent', '1');
    } catch {
      /* private mode */
    }
    setConsent(true);
  };
  // A few looks at the camera, a moment apart (a small turn of the head helps).
  const capture = async () => {
    if (!name.trim()) return;
    setStep('looking');
    setTaken(0);
    const prints: number[][] = [];
    try {
      await startEye();
      for (let i = 0; i < 14 && prints.length < 5; i++) {
        const sight = await look();
        if (sight?.print) {
          prints.push(sight.print);
          setTaken(prints.length);
        }
        await new Promise((r) => setTimeout(r, 450));
      }
    } catch {
      /* no camera, or it was refused */
    } finally {
      stopEye();
    }
    if (prints.length < 3) return setStep('failed');
    store([...people, { id: crypto.randomUUID(), name: name.trim().slice(0, 40), minor, note: note.trim().slice(0, 300), prints }]);
    setStep('done');
    setAdding(false);
    setName('');
    setMinor(false);
    setNote('');
  };
  useEffect(() => () => stopEye(), []);

  return (
    <section className={embedded ? 'family-embedded' : 'companion-family'} aria-label={t.famTitle}>
      {!embedded && (
        <header>
          <strong>{t.famTitle}</strong>
          <button type="button" className="companion-chat-close" onClick={onClose} aria-label={t.close}>
            ✕
          </button>
        </header>
      )}
      {!onPhone ? (
        <div className="companion-family-body">
          <p>{fill(t.famPhoneOnly, { agent })}</p>
        </div>
      ) : !consent ? (
        <div className="companion-family-body">
          <p>{fill(t.famConsent, { agent })}</p>
          <button type="button" className="companion-family-main" onClick={accept}>
            {t.famAccept}
          </button>
        </div>
      ) : (
        <div className="companion-family-body">
          {people.length === 0 && !adding && <p className="companion-family-empty">{fill(t.famEmpty, { agent })}</p>}
          <ul>
            {people.map((p) => (
              <li key={p.id}>
                <span className="companion-family-dot" aria-hidden="true">
                  {p.minor ? '🧒' : '🙂'}
                </span>
                <span className="companion-family-who">
                  <strong>{p.name}</strong>
                  <span>{p.minor ? t.famChild : t.famAdult}{p.note ? ` · ${p.note}` : ''}</span>
                </span>
                <button type="button" className="companion-family-remove" onClick={() => confirm(fill(t.famRemoveSure, { name: p.name, agent })) && store(people.filter((x) => x.id !== p.id))}>
                  {t.remove}
                </button>
              </li>
            ))}
          </ul>
          {adding ? (
            <div className="companion-family-add">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.famName} aria-label={t.famName} maxLength={40} />
              <label className="companion-family-check">
                <input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} />
                {t.famIsChild}
              </label>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={fill(t.famNote, { agent })} aria-label={fill(t.famNote, { agent })} rows={2} maxLength={300} />
              {step === 'looking' ? (
                <p className="companion-family-looking">
                  {t.famLook} {'●'.repeat(taken)}
                  {'○'.repeat(Math.max(0, 5 - taken))}
                </p>
              ) : (
                <button type="button" className="companion-family-main" disabled={!name.trim()} onClick={() => void capture()}>
                  📷 {t.famCapture}
                </button>
              )}
              {step === 'failed' && <p className="companion-family-failed">{t.famFailed}</p>}
            </div>
          ) : (
            <button type="button" className="companion-family-main" onClick={() => { setStep(''); setAdding(true); }}>
              + {t.famAdd}
            </button>
          )}
          <p className="companion-family-small">{fill(t.famPrivacy, { agent })}</p>
        </div>
      )}
    </section>
  );
}
