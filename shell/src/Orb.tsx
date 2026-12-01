/** The agent's picture when it has one; otherwise Faro's light. */
export function Orb({ avatar, className }: { avatar: string; className: string }) {
  return avatar ? <img className={`chat-orb avatar ${className}`} src={avatar} alt="" aria-hidden="true" /> : <span className={`chat-orb ${className}`} aria-hidden="true" />;
}
