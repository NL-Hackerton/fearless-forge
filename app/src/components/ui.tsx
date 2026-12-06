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

export function SampleChip({ text, strength }: { text: string; strength?: 'strong' | 'moderate' | 'thin' }) {
  const label = strength === 'thin' ? 'small sample' : strength === 'moderate' ? 'moderate sample' : strength === 'strong' ? 'solid sample' : undefined;
  return (
    <span className={`chip ${strength ?? ''}`} title={label}>
      n = {text}
      {label && <em> &middot; {label}</em>}
    </span>
  );
}

/** Horizontal meter, 0..1, with an optional marker line (e.g. a threshold). */
export function Meter({ value, marker, tone }: { value: number; marker?: number; tone?: 'good' | 'warn' | 'bad' | 'info' }) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped * 100)}>
      <div className={`meter-fill ${tone ?? 'info'}`} style={{ width: `${clamped * 100}%` }} />
      {marker != null && <div className="meter-marker" style={{ left: `${marker * 100}%` }} />}
    </div>
  );
}

export function RoleTag({ role }: { role: string }) {
  return <span className={`role role-${role}`}>{role === 'support' ? 'SUP' : role === 'jungle' ? 'JGL' : role.toUpperCase()}</span>;
}
