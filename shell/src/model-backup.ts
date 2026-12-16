/**
 * A second model from the same account, used by the engine when the chosen one is busy or out
 * of quota for a moment (Gemini says "overloaded" or rate-limits often, more on free keys).
 * Each model has its own limits, so switching answers at once instead of waiting through retries.
 * A lighter model of the same family first (Flash-Lite for Flash), then any other Flash, then
 * any other model of that account.
 */
export function backupModel(chosen: string, choices: string[]): string | null {
  const provider = chosen.split('/')[0];
  const others = choices.filter((c) => c !== chosen && c.split('/')[0] === provider && !/preview|exp|image|tts|live|embed/i.test(c));
  return others.find((c) => /lite/i.test(c)) ?? others.find((c) => /flash|mini|haiku/i.test(c)) ?? others[0] ?? null;
}
