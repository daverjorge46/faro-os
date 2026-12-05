import { useEffect, useState } from 'react';
import { translateTexts } from './api.ts';
import { lang } from './i18n.ts';

/**
 * The engine writes some things in English whatever language Faro is in: the agent's dreams,
 * skill descriptions, its own task notes. Those are shown in the owner's language, translated
 * once on the server (by a provider from the vault) and kept here.
 */

const SPANISH = / (el|la|los|las|que|de|del|y|en|para|con|por|una|un|es|se|su|lo|al|más|pero|como)(?= )/g;
const ENGLISH = / (the|and|you|your|is|are|to|of|it|this|that|with|for|was|were|on|in|as|be|have|has)(?= )/g;

/** Whether a text is plainly in the other language than the one Faro is shown in. */
export function foreign(text: string, to: 'es' | 'en' = lang): boolean {
  const lower = ` ${text.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ')} `;
  const es = (lower.match(SPANISH)?.length ?? 0) + (text.match(/[áéíóúñ¿¡]/gi)?.length ?? 0);
  const en = lower.match(ENGLISH)?.length ?? 0;
  if (to === 'es') return en >= 2 && en > es * 2;
  return es >= 2 && es > en * 2;
}

const STORE = `faro.tr.${lang}`;
let cache: Record<string, string> = {};
try {
  cache = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, string>;
} catch {
  cache = {};
}

function remember(source: string[], result: string[]): void {
  source.forEach((text, i) => (cache[text] = result[i] ?? text));
  const keys = Object.keys(cache);
  // Kept small: the oldest go first.
  for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete cache[old];
  try {
    localStorage.setItem(STORE, JSON.stringify(cache));
  } catch {
    // full or not available: they are translated again next time
  }
}

const inFlight = new Map<string, Promise<void>>();

async function fetchMissing(texts: string[]): Promise<void> {
  const missing = [...new Set(texts.filter((text) => cache[text] === undefined && !inFlight.has(text)))];
  for (let i = 0; i < missing.length; i += 30) {
    const batch = missing.slice(i, i + 30);
    const job = translateTexts(batch, lang)
      .then((reply) => {
        if (reply.translated) remember(batch, reply.texts);
      })
      .catch(() => undefined)
      .finally(() => batch.forEach((text) => inFlight.delete(text)));
    batch.forEach((text) => inFlight.set(text, job));
  }
  await Promise.all(texts.map((text) => inFlight.get(text)).filter(Boolean));
}

/** The texts in Faro's language: the originals at first, the translations as soon as they are there. */
export function useTranslated(texts: string[]): string[] {
  const wanted = texts.filter((text) => text && foreign(text));
  const signature = wanted.join('\u0000');
  const [, setVersion] = useState(0);
  useEffect(() => {
    if (!signature) return;
    let live = true;
    void fetchMissing(signature.split('\u0000')).then(() => live && setVersion((v) => v + 1));
    return () => {
      live = false;
    };
  }, [signature]);
  return texts.map((text) => (text && foreign(text) ? (cache[text] ?? text) : text));
}

/** A date the engine wrote in English ("April 5, 2026 at 3:10 AM"), in Faro's language; as it was if it cannot be read. */
export function localDate(text: string): string {
  const at = Date.parse(text.replace(/\s+at\s+/i, ' ').replace(/\s*\([^)]*\)\s*$/, ''));
  if (!Number.isFinite(at)) return text;
  const timed = /\d:\d\d/.test(text);
  return new Date(at).toLocaleString(lang, timed ? { dateStyle: 'long', timeStyle: 'short' } : { dateStyle: 'long' });
}
