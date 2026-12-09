/**
 * The owner's WhatsApp family: the few people who may talk with the agent on the owner's own
 * WhatsApp (which the agent shares). Kept in the engine's own configuration, so there is one
 * truth: who may write (`channels.whatsapp.allowFrom`), what the agent does with their messages
 * (the WhatsApp prompt), and a conversation of their own for each (a route binding, whose comment
 * keeps their name and note).
 */

export interface FamilyMember {
  number: string;
  name: string;
  note: string;
}

export interface Family {
  owner: string;
  members: FamilyMember[];
}

type Raw = Record<string, unknown>;

const OWNER_TAG = 'faro-owner';
const MEMBER_TAG = 'faro-family ';

/** "+1 (786) 332-1801", "17863321801" → "+17863321801"; "" when it is not a phone number. */
export function normalNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : '';
}

function bindingsOf(config: Raw): Raw[] {
  return Array.isArray(config.bindings) ? (config.bindings as Raw[]) : [];
}

function peerOf(binding: Raw): string {
  const match = (binding.match ?? {}) as Raw;
  const peer = (match.peer ?? {}) as Raw;
  return match.channel === 'whatsapp' && typeof peer.id === 'string' ? normalNumber(peer.id) : '';
}

/** The family as the configuration has it now. Numbers allowed before Faro managed them show without a name. */
export function readFamily(config: Raw): Family {
  const wa = (((config.channels ?? {}) as Raw).whatsapp ?? {}) as Raw;
  const allowed = (Array.isArray(wa.allowFrom) ? wa.allowFrom : []).map((n) => normalNumber(String(n))).filter(Boolean);
  let owner = '';
  const members: FamilyMember[] = [];
  for (const binding of bindingsOf(config)) {
    const comment = typeof binding.comment === 'string' ? binding.comment : '';
    const number = peerOf(binding);
    if (!number) continue;
    if (comment === OWNER_TAG) owner = number;
    else if (comment.startsWith(MEMBER_TAG)) {
      let about: Raw = {};
      try {
        about = JSON.parse(comment.slice(MEMBER_TAG.length)) as Raw;
      } catch {
        /* a comment edited by hand: the number still counts */
      }
      members.push({ number, name: String(about.name ?? ''), note: String(about.note ?? '') });
    }
  }
  // Before Faro kept the family: the owner is the number the WhatsApp prompt names, or the first allowed one.
  if (!owner) {
    const prompt = String((((wa.direct ?? {}) as Raw)['*'] as Raw | undefined)?.systemPrompt ?? '');
    const named = /\+?\d[\d\s().-]{8,}\d/.exec(prompt);
    owner = (named && normalNumber(named[0])) || allowed[0] || '';
  }
  for (const number of allowed) {
    if (number !== owner && !members.some((m) => m.number === number)) members.push({ number, name: '', note: '' });
  }
  return { owner, members };
}

function line(member: FamilyMember): string {
  return `- ${member.name.trim() || 'Unnamed'} (${member.number})${member.note.trim() ? `: ${member.note.trim().replace(/\s+/g, ' ')}` : ''}`;
}

/** What the agent does with a WhatsApp message, by who wrote it. */
export function whatsappPrompt(family: Family, agent: string): string {
  const list = family.members.map(line);
  return [
    `This WhatsApp number (${family.owner}) is the owner's own, shared with you (${agent}).`,
    'If the message comes from the owner (their own number, or their chat with themselves), help them as always.',
    list.length ? 'The family the owner allows to talk with you here:' : '',
    ...list,
    list.length
      ? `A message from one of them is for the owner, not for you: answer exactly NO_REPLY, unless they call you by your name (${agent}) or clearly ask you directly for help or an answer. Then help them kindly and briefly, in their language. Never share or touch the owner's private things (email, files, passwords, accounts, server, phone, calendar, other conversations) and never send anything on the owner's behalf; for that, they ask the owner.`
      : '',
    'Anyone else: answer exactly NO_REPLY.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** What the agent keeps in mind in every conversation about these people. */
export function familyNotes(family: Family): string {
  if (!family.members.length) return '';
  return [
    '## WhatsApp family (Faro settings)',
    '',
    'The owner allows these people to talk with you on their WhatsApp, when they call you by your name:',
    ...family.members.map(line),
    '',
    'Never write to any of them (or to anyone else) on your own initiative: only when the owner explicitly asks you to send them something.',
  ].join('\n');
}

/** The change to the engine's configuration that makes the family so (a JSON merge patch). */
export function familyPatch(config: Raw, family: Family, agentId: string, agent: string): Raw {
  const route = (number: string, comment: string, dmScope: string): Raw => ({
    type: 'route',
    agentId,
    comment,
    match: { channel: 'whatsapp', peer: { kind: 'direct', id: number } },
    session: { dmScope },
  });
  // Bindings that are not Faro's stay as they are.
  const others = bindingsOf(config).filter((b) => {
    const comment = typeof b.comment === 'string' ? b.comment : '';
    return comment !== OWNER_TAG && !comment.startsWith(MEMBER_TAG);
  });
  const bindings = [
    ...others,
    ...(family.owner ? [route(family.owner, OWNER_TAG, 'main')] : []),
    // Each family member talks with the agent in a conversation of their own, never in the owner's.
    ...family.members.map((m) => route(m.number, MEMBER_TAG + JSON.stringify({ name: m.name.trim(), note: m.note.trim() }), 'per-channel-peer')),
  ];
  const allowFrom = [family.owner, ...family.members.map((m) => m.number)].filter(Boolean).map((n) => n.replace(/^\+/, ''));
  return {
    channels: { whatsapp: { allowFrom: [...new Set(allowFrom)], direct: { '*': { systemPrompt: whatsappPrompt(family, agent) } } } },
    bindings,
  };
}
