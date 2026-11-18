import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useLabel, useT } from '../lib/i18n';
import { Icon, type IconName } from './Icon';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'ghost'; small?: boolean; icon?: boolean; block?: boolean };
export function Button({ variant, small, icon, block, className, type, ...p }: BtnProps) {
  return <button type={type ?? 'button'} {...p} className={`btn ${variant ?? ''} ${small ? 'sm' : ''} ${icon ? 'icon' : ''} ${block ? 'block' : ''} ${className ?? ''}`} />;
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span className="lbl">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> <span>{label}</span></label>;
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { t } = useT();
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="mh"><h3>{title}</h3><Button small icon variant="ghost" onClick={onClose} aria-label={t('close')}><Icon name="x" /></Button></div>
        {children}
      </div>
    </div>
  );
}
/** Side panel (slides in from the reading-direction end). Esc / backdrop closes it. */
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useT();
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="drawer-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="mh"><h3>{title}</h3><Button small icon variant="ghost" onClick={onClose} aria-label={t('close')}><Icon name="x" /></Button></div>
        {children}
      </aside>
    </div>
  );
}
export function Badge({ children, tone }: { children: ReactNode; tone?: 'ok' | 'warn' | 'danger' | 'info' }) { return <span className={`badge ${tone ?? ''}`}>{children}</span>; }

const TONES: Record<string, Record<string, 'ok' | 'warn' | 'danger' | 'info' | undefined>> = {
  fs: { DRAFT: undefined, AWAITING_PAYMENT: 'warn', SENT_TO_OPERATIONS: 'info', IN_PROGRESS: 'info', WAITING_DOCUMENTS: 'warn', WAITING_TRANSLATION: 'warn', READY_TO_SUBMIT: 'info', SUBMITTED: 'info', MODIFICATION_REQUIRED: 'warn', APPROVED: 'ok', REJECTED: 'danger', DELIVERED: 'ok', CLOSED: undefined },
  cls: { FULLY_PAID: 'ok', PARTIALLY_PAID: 'warn', PAY_AFTER_APPROVAL: 'info' },
  q: { POTENTIAL: 'ok', NOT_POTENTIAL: 'danger', UNSET: undefined },
  cs: { OPEN: 'info', PENDING: 'warn', ESCALATED: 'danger', CLOSED: undefined },
  ls: { NEW: 'info', CONTACTED: 'warn', QUALIFIED: 'ok', CONVERTED: 'ok', LOST: 'danger' },
  us: { ACTIVE: 'ok', INVITED: 'warn', DISABLED: 'danger' }, chs: { ACTIVE: 'ok', NEEDS_ATTENTION: 'danger', DISABLED: undefined }, ts: { OPEN: 'info', DONE: 'ok', CANCELLED: undefined },
};
/** Translated, colour-coded badge for a server enum: <Status kind="fs" value="DRAFT" /> */
export function Status({ kind, value }: { kind: keyof typeof TONES; value: string }) { const label = useLabel(); return <Badge tone={TONES[kind]?.[value]}>{label(kind, value)}</Badge>; }
export const ClassBadge = ({ c }: { c: string }) => <Status kind="cls" value={c} />;

const PALETTE = ['#0b63ce', '#7c3aed', '#0e9f6e', '#d97706', '#db2777', '#0891b2', '#4f46e5', '#b45309'];
export function Avatar({ name, presence, size }: { name?: string | null; presence?: string; size?: 'sm' | 'lg' }) {
  const n = (name ?? '?').trim(); const initials = n.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const color = PALETTE[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];
  return <span className={`avatar ${size ?? ''}`} style={{ background: color }} aria-hidden="true">{initials}{presence && <span className={`pres ${presence}`} />}</span>;
}
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <div className="page-head"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions && <div className="row">{actions}</div>}</div>;
}
export function Card({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return <section className="card">{title && <div className="card-head"><span>{title}</span>{actions && <span className="row">{actions}</span>}</div>}<div className={pad ? 'card-body' : ''}>{children}</div></section>;
}
export function Stat({ icon, label, value, tone, to }: { icon: IconName; label: string; value: ReactNode; tone?: 'ok' | 'warn' | 'danger'; to?: string }) {
  const inner = <><div className={`ico ${tone ?? ''}`}><Icon name={icon} size={22} /></div><div><div className="num">{value}</div><div className="lbl">{label}</div></div></>;
  return to ? <Link to={to} className="card stat">{inner}</Link> : <div className="card stat">{inner}</div>;
}
export function Skeleton({ rows = 4 }: { rows?: number }) { return <div className="stack" style={{ padding: 16 }} aria-busy="true">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ width: `${95 - i * 9}%` }} />)}</div>; }
export const Spinner = () => <Skeleton rows={3} />;
export function Empty({ icon = 'list', text }: { icon?: IconName; text?: string }) { const { t } = useT(); return <div className="empty"><Icon name={icon} size={36} /><div>{text ?? t('empty')}</div></div>; }
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<[T, string]>; value: T; onChange: (v: T) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Segmented<T extends string>({ items, value, onChange }: { items: Array<[T, ReactNode]>; value: T; onChange: (v: T) => void }) {
  return <div className="seg" role="group">{items.map(([k, l]) => <button key={k} className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
/** Renders EXACTLY what the API returned. The backend decides masking; the UI never unmasks. */
export const MaskedPhone = ({ value }: { value?: string | null }) => <span className="ltr">{value ?? '—'}</span>;
export function Money({ v, cur }: { v: string | number | null | undefined; cur?: string }) { const { fmt, lang } = useT(); const c = cur ?? 'EGP'; return <span className="ltr nowrap">{fmt.money(v)} {c === 'EGP' && lang === 'ar' ? 'ج.م' : c}</span>; }

/** Dropdown that closes on outside click / Escape. */
export function useMenu() {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  return { open, setOpen, ref };
}

// ---- toasts + confirm dialog ----
const ToastCtx = createContext<{ toast: (msg: string, error?: boolean) => void; confirm: (msg: string, danger?: boolean) => Promise<boolean> }>({ toast: () => {}, confirm: async () => false });
export const useToast = () => useContext(ToastCtx).toast;
export const useConfirm = () => useContext(ToastCtx).confirm;
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const [items, setItems] = useState<Array<{ id: number; msg: string; error?: boolean }>>([]);
  const [ask, setAsk] = useState<{ msg: string; danger?: boolean; res: (v: boolean) => void } | null>(null);
  const toast = useCallback((msg: string, error?: boolean) => { const id = Date.now() + Math.random(); setItems((x) => [...x, { id, msg, error }]); setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4500); }, []);
  const confirm = useCallback((msg: string, danger?: boolean) => new Promise<boolean>((res) => setAsk({ msg, danger, res })), []);
  const answer = (v: boolean) => { ask?.res(v); setAsk(null); };
  return (
    <ToastCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toast-host" aria-live="polite">{items.map((i) => <div key={i.id} className={`toast ${i.error ? 'error' : ''}`}><Icon name={i.error ? 'alert' : 'ok'} />{i.msg}</div>)}</div>
      {ask && <Modal title={t('confirm')} onClose={() => answer(false)}><p style={{ marginTop: 0 }}>{ask.msg}</p><div className="row end"><Button onClick={() => answer(false)}>{t('cancel')}</Button><Button variant={ask.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{t('confirm')}</Button></div></Modal>}
    </ToastCtx.Provider>
  );
}
