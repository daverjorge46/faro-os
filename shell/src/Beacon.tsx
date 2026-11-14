export type RunPhase = 'idle' | 'preparing' | 'model' | 'answering' | 'listening';

/** The agent's presence: a lighthouse lamp that sweeps while it works and breathes while it answers. */
export function Beacon({ phase = 'idle', size = 'large' }: { phase?: RunPhase; size?: 'large' | 'small' }) {
  return (
    <div className={`beacon beacon-${size} beacon-${phase}`} aria-hidden="true">
      <div className="beacon-sweep" />
      <div className="beacon-halo" />
      <div className="beacon-core" />
    </div>
  );
}
