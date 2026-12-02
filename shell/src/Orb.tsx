import type { CSSProperties } from 'react';

/**
 * The agent's picture when it has one, otherwise Faro's light. Its state shows
 * around it: a turning halo while it works, ripples while it speaks, a soft
 * ring while it listens.
 */
export function Orb({ avatar, className }: { avatar: string; className: string }) {
  const style: CSSProperties | undefined = avatar ? { backgroundImage: `url("${avatar.replace(/"/g, '%22')}")` } : undefined;
  return <span className={`chat-orb${avatar ? ' avatar' : ''} ${className}`} style={style} aria-hidden="true" />;
}
