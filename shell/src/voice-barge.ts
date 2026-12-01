/**
 * While the agent speaks, the microphone stays open so the person can cut in.
 * It also hears the agent's own voice coming out of the speaker, so what is
 * heard is compared with what is being said: words the agent is saying are an
 * echo, anything else is the person.
 */

export type Heard = 'none' | 'echo' | 'stop' | 'speech';

function wordsOf(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .match(/[a-z0-9]+/g) ?? []
  );
}

/** Said on their own, these only mean "be quiet": they are not passed on as a message. */
const STOP = /^(?:(?:oye|hey|ok|okay|vale)\s+)?(?:(?:norton\s+)?(?:para|stop|espera|silencio|callate|calla|basta|detente|alto|wait|quiet|pause|pausa)(?:\s+(?:ya|norton|por favor|please|un momento|para|stop))*|norton)$/;

export function isStopOnly(heard: string): boolean {
  const words = wordsOf(heard);
  return words.length > 0 && words.length <= 5 && STOP.test(words.join(' '));
}

export function interruption(heard: string, speaking: string): Heard {
  const words = wordsOf(heard);
  if (words.length === 0) return 'none';
  const said = new Set(wordsOf(speaking));
  const own = words.filter((word) => said.has(word)).length / words.length;
  // A lone "para" is as likely the agent's own word as an order; with the agent's name, or repeated, it is an order.
  if (isStopOnly(heard) && (words.length > 1 || !said.has(words[0]!))) return 'stop';
  if (own > 0.6) return 'echo';
  // One stray word is too little to cut the agent off.
  return words.length >= 2 ? 'speech' : 'none';
}
