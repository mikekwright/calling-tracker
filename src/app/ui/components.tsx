'use client';
// Small shared pieces. Keep screen-specific layout in the screen's own folder.
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { ToastSlot } from './toasts';
import type { Seat } from '@/domain/types';

const PATHS = {
  call: 'M4.5 11.5 L11.5 4.5 M6 4.5 H11.5 V10',
  release: 'M11.5 4.5 L4.5 11.5 M4.5 6 V11.5 H10',
  plus: 'M8 3 V13 M3 8 H13',
  right: 'M3 8 H13 M9 4 L13 8 L9 12',
  chevron: 'M6 3 L11 8 L6 13',
  back: 'M10 3 L5 8 L10 13',
  close: 'M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5',
  check: 'M3 8.5 L6.5 12 L13 4.5',
  alert: 'M8 2.5 L14 13 H2 Z M8 6.5 V9.5 M8 11.4 V11.5',
  link: 'M6.5 9.5 L9.5 6.5 M7 4.5 L8.2 3.3 A2.6 2.6 0 0 1 12.7 7.8 L11.5 9 M9 11.5 L7.8 12.7 A2.6 2.6 0 0 1 3.3 8.2 L4.5 7',
  clock: 'M8 2.5 A5.5 5.5 0 1 0 8 13.5 A5.5 5.5 0 1 0 8 2.5 M8 5 V8 L10 9.5',
  person: 'M8 3 A2.5 2.5 0 1 0 8 8 A2.5 2.5 0 1 0 8 3 M3.5 13 C3.5 10.6 5.4 9.5 8 9.5 C10.6 9.5 12.5 10.6 12.5 13',
  people: 'M6 4 A2 2 0 1 0 6 8 A2 2 0 1 0 6 4 M2.5 12.5 C2.5 10.6 4 9.6 6 9.6 C8 9.6 9.5 10.6 9.5 12.5 M11.2 5 A1.6 1.6 0 1 0 11.2 8.2 M11.2 9.8 C12.7 9.8 13.6 10.6 13.6 12',
  search: 'M7 2.5 A4.5 4.5 0 1 0 7 11.5 A4.5 4.5 0 1 0 7 2.5 M10.5 10.5 L14 14',
  dots: 'M3 8 H3.1 M8 8 H8.1 M13 8 H13.1',
} as const;
export type IconName = keyof typeof PATHS;

/** Decorative unless `label` is given. */
export function Icon({ name, label, size = 16 }: { name: IconName; label?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={name === 'dots' ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Grip({ label = 'Drag' }: { label?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" role="img" aria-label={label} style={{ color: 'var(--sub)', flexShrink: 0 }}>
      {[3.5, 8, 12.5].flatMap((y) => [5.5, 10.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" />))}
    </svg>
  );
}

/** A call or a release, told apart by colour, fill, icon and (when `word`) the word itself. */
export function Chip({ kind, children, word }: { kind: 'call' | 'release'; children?: ReactNode; word?: boolean }) {
  return (
    <span className={`chip ${kind}`}>
      <Icon name={kind} />
      <span>
        {word ? (kind === 'call' ? 'Call' : 'Release') : null}
        {word && children ? ' · ' : null}
        {children}
      </span>
    </span>
  );
}

const SEAT_ICON: Record<Seat, IconName> = { open: 'clock', filled: 'person', shared: 'people' };
const SEAT_WORD: Record<Seat, string> = { open: 'Open', filled: 'Filled', shared: 'Shared' };
/** Whether a calling is open, filled (its holder would be released) or shared (others keep serving). */
export function SeatMark({ seat, children }: { seat: Seat; children?: ReactNode }) {
  return (
    <span className={`seat ${seat}`}>
      {seat === 'open' ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.2 2.2" aria-hidden>
          <circle cx="8" cy="8" r="5" />
        </svg>
      ) : (
        <Icon name={SEAT_ICON[seat]} />
      )}
      <span>{children ?? SEAT_WORD[seat]}</span>
    </span>
  );
}

export function Badge({ children, icon, warn }: { children: ReactNode; icon?: IconName; warn?: boolean }) {
  return (
    <span className={`badge ${warn ? 'warn' : ''}`}>
      {warn ? <Icon name="alert" /> : icon ? <Icon name={icon} /> : null}
      <span>{children}</span>
    </span>
  );
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
export function Avatar({ name, small }: { name: string; small?: boolean }) {
  return (
    <span className={`avatar ${small ? 'small' : ''}`} aria-hidden>
      {initials(name)}
    </span>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const radioGroup = (el: Element) => (el instanceof HTMLInputElement && el.type === 'radio' && el.name ? el.name : null);
/** The places Tab stops inside `root`, in order. A group of radio buttons is one stop, as it is for the browser. */
function tabStops(root: HTMLElement) {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
  const chosen = new Set(all.filter((el) => radioGroup(el) && (el as HTMLInputElement).checked).map(radioGroup));
  return all.filter((el) => !radioGroup(el) || (el as HTMLInputElement).checked || !chosen.has(radioGroup(el)));
}
const sameStop = (a: Element | null, b: Element) => a === b || (!!a && !!radioGroup(a) && radioGroup(a) === radioGroup(b));
/** The dialog on top, when several are open. */
const topDialog = () => [...document.querySelectorAll<HTMLElement>('.dialog[aria-modal="true"]')].pop() ?? null;

/**
 * Keeps the keyboard inside `ref` while `active()` says so: Tab from the last control goes to the
 * first, Shift+Tab from the first goes to the last, and focus that lands outside is brought back.
 */
function useFocusTrap(ref: RefObject<HTMLElement | null>, active: (el: HTMLElement) => boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current;
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || !root || !active(root)) return;
      const stops = tabStops(root);
      const at = document.activeElement;
      const outside = !at || !root.contains(at) || at === root;
      const first = stops[0];
      const last = stops[stops.length - 1];
      let to: HTMLElement | undefined;
      if (!stops.length) to = root;
      else if (e.shiftKey && (outside || sameStop(at, first))) to = last;
      else if (!e.shiftKey && (outside || sameStop(at, last))) to = first;
      if (!to) return;
      e.preventDefault();
      to.focus();
    };
    // A safety net for focus that arrives some other way (a control that went away, a script).
    const onFocus = (e: FocusEvent) => {
      const root = ref.current;
      if (root && active(root) && e.target instanceof Node && !root.contains(e.target)) (tabStops(root)[0] ?? root).focus();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
    };
  }, [ref, active]);
}
const isTopDialog = (el: HTMLElement) => topDialog() === el;
/** The side panel covers the whole screen on a phone, so there it holds the keyboard like a dialog does. */
const isFullScreenPanel = (el: HTMLElement) => !topDialog() && el.getBoundingClientRect().width >= window.innerWidth;

/** Centred on desktop and tablet, full screen on a phone. Tab stays inside it; closing puts the keyboard back where it was. */
export function Dialog({ title, onClose, children, footer, width }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEscape(onClose);
  useFocusTrap(ref, isTopDialog);
  useEffect(() => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && at !== document.body && !ref.current?.contains(at)) opener.current = at;
    if (!ref.current?.contains(at)) ref.current?.focus();
    return () => {
      // Only when nothing else has taken the keyboard already (the board puts it back itself).
      const el = opener.current;
      if (el?.isConnected && (!document.activeElement || document.activeElement === document.body)) el.focus();
    };
  }, []);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={ref} style={width ? ({ '--dialog-w': `${width}px` } as React.CSSProperties) : undefined}>
        <div className="dialog-head">
          <h2 id={id} style={{ fontSize: 22 }}>
            {title}
          </h2>
          <button className="btn icon bare" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {/* Messages raised while the dialog is open show here, above its buttons, never over them. */}
        <div className="dialog-tail">
          <ToastSlot level={2} />
          {footer ? <div className="dialog-foot">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}

/** Beside the content on desktop and tablet, full screen on a phone. */
export function SidePanel({ title, subtitle, onClose, children }: { title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  useEscape(onClose);
  useFocusTrap(ref, isFullScreenPanel);
  return (
    <aside className="sidepanel" role="dialog" aria-labelledby={id} ref={ref}>
      <div className="dialog-head">
        <div className="stack" style={{ gap: 4 }}>
          <h2 id={id} style={{ fontSize: 24 }}>
            {title}
          </h2>
          {subtitle ? <div className="sub">{subtitle}</div> : null}
        </div>
        <button className="btn icon bare" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      <div className="sidepanel-body">{children}</div>
      <ToastSlot level={1} />
    </aside>
  );
}

/** "3 days" style wording. */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
