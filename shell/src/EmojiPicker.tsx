import { t } from './i18n.ts';

/** A chosen set of emoji for the agent: tap one instead of typing it (a computer has no emoji keyboard). */
const EMOJI = [
  '🦊', '🦉', '🐺', '🐻', '🐼', '🐱', '🐶', '🦁', '🐯', '🐲', '🦄', '🐙',
  '🤖', '👾', '🧠', '🧭', '🗝️', '🔭', '💡', '⚡', '🔥', '🌙', '☀️', '⭐',
  '🌊', '🌿', '🌸', '🍀', '🌈', '❄️', '🎧', '🎵', '🎨', '📚', '🚀', '🛡️',
  '💎', '🪄', '🧿', '🗼', '🏝️', '😊', '😎', '🤓', '🥷', '🧙', '👻', '❤️',
];

/** The emoji to choose from, as big buttons; the chosen one is marked. */
export function EmojiPicker({ value, onPick }: { value: string; onPick: (emoji: string) => void }) {
  return (
    <div className="emoji-picker" role="group" aria-label={t.profileEmoji}>
      {EMOJI.map((e) => (
        <button
          key={e}
          type="button"
          className={value.trim() === e ? 'emoji-choice picked' : 'emoji-choice'}
          aria-pressed={value.trim() === e}
          onClick={() => onPick(value.trim() === e ? '' : e)}
        >
          {e}
        </button>
      ))}
    </div>
  );
}
