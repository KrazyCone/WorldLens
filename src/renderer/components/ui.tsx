import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useApp, type ToastMessage } from '../state/store';
import { Icon } from './Icon';

export function Button({
  children,
  variant,
  size,
  icon,
  loading,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger';
  size?: 'sm';
  icon?: string;
  loading?: boolean;
}) {
  return (
    <button
      className={`btn ${variant ?? ''} ${size ?? ''} ${className}`}
      {...rest}
      disabled={rest.disabled || loading}
    >
      {loading ? <span className="spinner" /> : icon ? <Icon name={icon} size={14} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string; active?: boolean }) {
  return (
    <button
      className={`btn icon ${active ? 'primary' : 'ghost'}`}
      title={label}
      aria-label={label}
      {...rest}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = '',
  bodyClass = '',
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-head">
          <div className="panel-title">{title}</div>
          <div className="spacer" />
          {actions}
        </header>
      )}
      <div className={`panel-body ${bodyClass}`}>{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
  style,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="field" style={style}>
      <label>{label}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  mono,
  onEnter,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  onEnter?: () => void;
  invalid?: boolean;
}) {
  return (
    <input
      className={`input ${mono ? 'mono' : ''}`}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      style={invalid ? { borderColor: 'var(--danger)' } : undefined}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onEnter?.();
      }}
    />
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <input
      className="input mono"
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (Number.isFinite(next)) onChange(next);
      }}
    />
  );
}

export function Select<T extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <select className="select" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as T)}>
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="track" />
      <span>{label}</span>
    </label>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  return (
    <div className="field">
      <div className="row">
        <label style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 550 }}>{label}</label>
        <div className="spacer" />
        <span className="mono tiny faint">{format ? format(value) : value}</span>
      </div>
      <input
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="seg">
      {options.map((option) => (
        <button
          key={option.value}
          className={value === option.value ? 'active' : ''}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({
  children,
  tone,
  title,
}: {
  children: ReactNode;
  tone?: 'accent' | 'warn' | 'danger';
  title?: string;
}) {
  return (
    <span className={`badge ${tone ?? ''}`} title={title}>
      {children}
    </span>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  return (
    <div className="field">
      {label && (
        <div className="row">
          <span className="tiny muted">{label}</span>
          <div className="spacer" />
          <span className="mono tiny faint">{Math.round(value * 100)}%</span>
        </div>
      )}
      <div className="progress">
        <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} style={{ opacity: 0.5 }} />
      <div style={{ fontWeight: 600, color: 'var(--text)' }}>{title}</div>
      {children && <div className="hint" style={{ maxWidth: 420 }}>{children}</div>}
      {action}
    </div>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </div>
  );
}

export function KeyValue({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}

const TooltipContext = createContext<{ show: (rect: DOMRect, text: string) => void; hide: () => void } | null>(null);

export function TooltipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const show = useCallback((rect: DOMRect, text: string) => {
    setTip({ x: rect.left + rect.width / 2, y: rect.bottom + 8, text });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  const value = useMemo(() => ({ show, hide }), [show, hide]);
  return (
    <TooltipContext.Provider value={value}>
      {children}
      {tip && (
        <div className="tooltip" style={{ left: tip.x, top: tip.y, transform: 'translateX(-50%)' }}>
          {tip.text}
        </div>
      )}
    </TooltipContext.Provider>
  );
}

export function Tip({ text, children }: { text: string; children: ReactNode }) {
  const ctx = useContext(TooltipContext);
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <span
      ref={ref}
      style={{ display: 'contents' }}
      onMouseEnter={() => {
        if (ctx && ref.current) ctx.show(ref.current.getBoundingClientRect(), text);
      }}
      onMouseLeave={() => ctx?.hide()}
    >
      {children}
    </span>
  );
}

export function Modal({
  title,
  children,
  footer,
  onClose,
  width,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" style={width ? { width: `min(${width}px, 100%)` } : undefined} role="dialog" aria-label={title}>
        <div className="modal-head">
          {title}
          <div className="spacer" />
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ColorPicker({
  value,
  onChange,
  colors,
}: {
  value: string;
  onChange: (value: string) => void;
  colors: string[];
}) {
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={`Color ${color}`}
          onClick={() => onChange(color)}
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            background: color,
            border: value === color ? '2px solid var(--text)' : '2px solid transparent',
            cursor: 'pointer',
            padding: 0,
          }}
        />
      ))}
      <input
        type="color"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ width: 26, height: 24, background: 'transparent', border: 'none', padding: 0, cursor: 'pointer' }}
        aria-label="Custom color"
      />
    </div>
  );
}

export function useFormId(prefix: string) {
  const id = useId();
  return `${prefix}-${id}`;
}

export function ToastHost({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone === 'error' ? 'error' : toast.tone === 'warn' ? 'warn' : ''}`} onClick={() => onDismiss(toast.id)}>
          {toast.text}
        </div>
      ))}
    </div>
  );
}

export function useToast() {
  return useApp((s) => s.toast);
}
