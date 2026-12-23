import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useObjectUrl } from '../lib/hooks';

const paths: Record<string, string[]> = {
  home: ['M3 10.5 12 3l9 7.5', 'M5 9.5V21h14V9.5', 'M9.5 21v-6h5v6'],
  drive: ['M12 13.5 16 9', 'M20.5 16.5a9 9 0 1 0-17 0', 'M12 17.5v.01'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  fuel: ['M4 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16', 'M4 11h9', 'M13 6h2.5A1.5 1.5 0 0 1 17 7.5V16a2 2 0 0 0 4 0v-5l-3-3', 'M3 21h11'],
  chart: ['M4 20V4', 'M4 20h16', 'M8 16l3.5-4 3 2.5L20 8'],
  gear: [
    'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
    'M12 3v2',
    'M12 19v2',
    'M3 12h2',
    'M19 12h2',
    'M5.6 5.6 7 7',
    'M17 17l1.4 1.4',
    'M18.4 5.6 17 7',
    'M7 17l-1.4 1.4'
  ],
  plus: ['M12 5v14', 'M5 12h14'],
  camera: [
    'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z',
    'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z'
  ],
  trash: ['M4 7h16', 'M9 7V5h6v2', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
  crop: ['M6 3v13a2 2 0 0 0 2 2h13', 'M3 6h13a2 2 0 0 1 2 2v13'],
  share: ['M12 16V4', 'M8 8l4-4 4 4', 'M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  back: ['M15 5l-7 7 7 7'],
  pin: ['M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z', 'M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7v5l3 2'],
  car: ['M5 16h14', 'M6 16l1.5-5h9L18 16', 'M4 16v3h3v-3', 'M17 16v3h3v-3', 'M7.5 13h.01', 'M16.5 13h.01'],
  download: ['M12 4v10', 'M8 10l4 4 4-4', 'M5 19h14'],
  upload: ['M12 20V10', 'M8 14l4-4 4 4', 'M5 5h14'],
  check: ['M5 13l4 4L19 7'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v5', 'M12 8h.01']
};

export function Icon({
  name,
  size = 20,
  className = ''
}: {
  name: keyof typeof paths | string;
  size?: number;
  className?: string;
}) {
  const d = paths[name] ?? paths.info;
  return (
    <svg
      className={`icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {d.map((p, i) => (
        <path key={i} d={p} />
      ))}
    </svg>
  );
}

export function Card({
  title,
  action,
  children,
  className = '',
  ariaLabel
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const titleId = useId();
  const label = typeof title === 'string' ? title : ariaLabel;
  return (
    <section
      className={`card ${className}`}
      aria-label={!title || typeof title !== 'string' ? label : undefined}
      aria-labelledby={typeof title === 'string' ? titleId : undefined}
    >
      {(title || action) && (
        <div className="card-head">
          {title && <h2 id={typeof title === 'string' ? titleId : undefined}>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  unit,
  hint,
  tone
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: string;
  tone?: 'danger' | 'success' | 'warning' | 'red' | 'green' | 'amber';
}) {
  const toneClass =
    tone === 'red' ? 'danger' : tone === 'green' ? 'success' : tone === 'amber' ? 'warning' : tone;
  return (
    <div className={`stat ${toneClass ? `tone-${toneClass}` : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value num">
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function PageHead({
  eyebrow,
  title,
  sub,
  action
}: {
  eyebrow?: string;
  title: string;
  sub?: string;
  action?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {action}
    </header>
  );
}

export function Empty({
  icon = 'info',
  title,
  body,
  children,
  headingLevel = 2
}: {
  icon?: string;
  title: string;
  body?: string;
  children?: ReactNode;
  headingLevel?: 2 | 3 | 'div';
}) {
  const Heading = headingLevel === 'div' ? 'div' : (`h${headingLevel}` as 'h2' | 'h3');
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <Heading className={headingLevel === 'div' ? 'empty-title' : undefined}>{title}</Heading>
      {body && <p>{body}</p>}
      {children}
    </div>
  );
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true');
}

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  busy = false,
  dismissible = true
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  dismissible?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const canDismiss = dismissible && !busy;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = getFocusable(panel);
      (focusable[0] ?? panel).focus();
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!panelRef.current) return;
      if (event.key === 'Escape') {
        if (canDismiss) {
          event.preventDefault();
          onClose();
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable(panelRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !panelRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [open, canDismiss, onClose]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-labelledby={titleId}
      onClick={() => {
        if (canDismiss) onClose();
      }}
    >
      <div className="modal" ref={panelRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} disabled={!canDismiss}>
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="spinner-row">
      <span className="spinner" />
      {label && <span className="muted">{label}</span>}
    </span>
  );
}

export function PhotoField({
  label,
  blob,
  onChange,
  disabled
}: {
  label: string;
  blob?: Blob;
  onChange: (blob: Blob | undefined) => void;
  disabled?: boolean;
}) {
  const url = useObjectUrl(blob);
  return (
    <div className="photo-field">
      <div className="photo-preview">
        {url ? <img src={url} alt={label} /> : <span className="photo-empty">No photo</span>}
      </div>
      <div className="photo-actions">
        <label
          className={`btn sm ghost ${disabled ? 'disabled' : ''}`}
          style={{ position: 'relative', overflow: 'hidden' }}
          aria-disabled={disabled || undefined}
        >
          <Icon name="camera" size={16} />
          {blob ? 'Retake' : 'Take photo'}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            aria-label={label}
            disabled={disabled}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              opacity: 0,
              cursor: disabled ? 'not-allowed' : 'pointer'
            }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onChange(file);
              e.currentTarget.value = '';
            }}
          />
        </label>
        {blob && (
          <button type="button" className="btn sm danger" onClick={() => onChange(undefined)} disabled={disabled}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = options.findIndex((o) => o.value === value);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % options.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else return;
    event.preventDefault();
    const nextValue = options[next].value;
    onChange(nextValue);
    refs.current[next]?.focus();
  };

  return (
    <div className="segmented" role="radiogroup" aria-label={ariaLabel} onKeyDown={onKeyDown}>
      {options.map((opt, i) => {
        const selected = value === opt.value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className={selected ? 'active' : ''}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
