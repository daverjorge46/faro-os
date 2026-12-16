/**
 * The engine's answer when the AI account refused the request, told apart so the chat can say
 * what is going on and what to do (the engine's own words are vague: "needs a short break").
 * 'limit': the account is out of requests for now (a rate or daily limit; Gemini's free tier
 * allows very few a day). 'busy': the AI service is overloaded for a moment.
 */
export type AiLimit = 'limit' | 'busy';

export function aiLimit(text: string | undefined): AiLimit | null {
  if (!text || !text.trimStart().startsWith('⚠️')) return null;
  if (/needs a short break|rate limit|usage limit|quota|requests per (day|minute)|free tier|resource.?exhausted/i.test(text)) return 'limit';
  if (/temporarily overloaded|services? (is|are) busy|is having trouble/i.test(text)) return 'busy';
  return null;
}

/** "google/gemini-3.8-flash" → "google". */
export function providerOf(model: string | undefined): string {
  return (model ?? '').split('/')[0] ?? '';
}
