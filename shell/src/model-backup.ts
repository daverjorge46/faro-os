import { fill, t } from './i18n.ts';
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

/**
 * A model from another connected account, for when the chosen account cannot answer at all (no
 * balance, refused, signed out): a light one first.
 */
export function otherAccountModel(chosen: string, choices: string[]): string | null {
  const provider = chosen.split('/')[0];
  const others = choices.filter((c) => c.split('/')[0] !== provider && !/preview|exp|image|tts|live|embed/i.test(c));
  return others.find((c) => /flash|haiku|mini|sonnet/i.test(c)) ?? others[0] ?? null;
}

type Request = <T = unknown>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

/**
 * The one model the agent thinks with, everywhere: the chat, the animated screen, WhatsApp, the
 * modes and the automations. Its backups: a lighter one of the same account, then another account.
 */
export async function setAgentModel(request: Request, agentId: string, model: string, choices: string[]): Promise<void> {
  await request('agents.update', { agentId, model });
  const fallbacks = [backupModel(model, choices), otherAccountModel(model, choices)].filter((m): m is string => !!m);
  try {
    const { hash } = await request<{ hash?: string }>('config.get', {});
    await request('config.patch', {
      // Its helpers (the tasks it hands out) think with the same model: they followed a default of
      // their own before, so a change of model or provider never reached them.
      raw: JSON.stringify({ agents: { entries: { [agentId]: { model: { primary: model, fallbacks }, subagents: { model: { primary: model, fallbacks } } } } } }),
      replacePaths: [`agents.entries.${agentId}.model.fallbacks`, `agents.entries.${agentId}.subagents.model.fallbacks`],
      ...(hash ? { baseHash: hash } : {}),
    });
  } catch {
    /* the agent works without backups */
  }
  // The animated screen may have a model of its own (Menu → AI models); otherwise it follows too.
  const roles: { companion?: string } = await fetch('/faro/api/ai-roles')
    .then((r) => (r.ok ? (r.json() as Promise<{ companion?: string }>) : {}))
    .catch(() => ({}));
  const companionOwn = roles.companion && roles.companion !== 'same' ? roles.companion : '';
  // Every conversation of the agent follows it (a conversation kept its own model before, and
  // the animated screen then thought with another one than the chat).
  const list = await request<{ sessions?: Array<{ key?: string; model?: string; modelProvider?: string }> }>('sessions.list', { limit: 500 }).catch(() => ({ sessions: [] }));
  const failed: string[] = [];
  for (const s of list.sessions ?? []) {
    const key = String(s.key ?? '');
    if (!key.startsWith(`agent:${agentId}:`) || /:subagent:/.test(key)) continue;
    const want = companionOwn && /:faro-mode-companion$/.test(key) ? companionOwn : model;
    if (s.modelProvider && s.model && `${s.modelProvider}/${s.model}` === want) continue;
    const error = await moveSession(request, key, want);
    if (error && /:main$/.test(key)) failed.push(error);
  }
  // The main conversation (the chat, the calls) is the one that matters: never a silent failure.
  if (failed.length) throw new Error(fill(t.mindMainNotMoved, { reason: failed[0]! }));
}

/**
 * Moves one conversation to a model. A conversation keeps the way it runs (a Claude subscription
 * runs through Claude's own program): another provider needs that cleared too. A conversation busy
 * answering refuses for a moment: tried again. The reason, if it still refuses.
 */
async function moveSession(request: Request, key: string, model: string): Promise<string> {
  let reason = '';
  for (const patch of [{ model }, { model, agentRuntime: null }, { model, agentRuntime: null }]) {
    try {
      await request('sessions.patch', { key, ...patch });
      return '';
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  return reason;
}

/** Sets the animated screen's own model ('same' follows the agent's). */
export async function setCompanionModel(request: Request, agentId: string, choice: string, agentModel: string): Promise<void> {
  await fetch('/faro/api/ai-roles', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companion: choice }) });
  const model = choice === 'same' ? agentModel : choice;
  if (!model) return;
  const list = await request<{ sessions?: Array<{ key?: string }> }>('sessions.list', { limit: 500 }).catch(() => ({ sessions: [] }));
  for (const s of list.sessions ?? []) {
    const key = String(s.key ?? '');
    if (key.startsWith(`agent:${agentId}:`) && /:faro-mode-companion$/.test(key)) await request('sessions.patch', { key, model }).catch(() => undefined);
  }
}
