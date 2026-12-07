import type { ReactNode } from 'react';

export const pct = (value: number | null | undefined, digits = 0) =>
  value == null || Number.isNaN(value) ? 'n/a' : `${(value * 100).toFixed(digits)}%`;

export function Card({ title, subtitle, actions, children, className }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

const CHIP_LABEL = { strong: 'solid sample', moderate: 'moderate sample', thin: 'small sample' } as const;

export function SampleChip({ text, strength }: { text: string; strength?: keyof typeof CHIP_LABEL }) {
  const label = strength ? CHIP_LABEL[strength] : undefined;
  return (
    <span className="chip" data-strength={strength} title={label}>
      n = {text}
      {label && <em> &middot; {label}</em>}
    </span>
  );
}

/** Horizontal meter, 0..1, with an optional marker line (e.g. a threshold). */
export function Meter({ value, marker, tone = 'info' }: { value: number; marker?: number; tone?: 'good' | 'warn' | 'bad' | 'info' }) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)}>
      <div className="meter-fill" data-tone={tone} style={{ width: `${clamped * 100}%` }} />
      {marker != null && <div className="meter-marker" style={{ left: `${marker * 100}%` }} />}
    </div>
  );
}

export function RoleTag({ role }: { role: string }) {
  return <span className={`role role-${role}`}>{role === 'support' ? 'SUP' : role === 'jungle' ? 'JGL' : role.toUpperCase()}</span>;
}
