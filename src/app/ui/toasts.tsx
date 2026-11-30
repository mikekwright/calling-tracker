'use client';
// Toasts: short messages after an action. They are drawn in the surface the person is working in
// (an open dialog, else the side panel, else the corner of the page), in a place of their own,
// so they never sit over that surface's buttons.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}
interface Slot {
  el: HTMLElement;
  level: number;
}
const ToastContext = createContext<{ say: (text: string) => void; fail: (err: unknown) => void }>({ say: () => {}, fail: () => {} });
export const useToast = () => useContext(ToastContext);
const SlotContext = createContext<(el: HTMLElement, level: number) => () => void>(() => () => {});

/** A place for toasts inside a dialog (level 2) or the side panel (level 1). The highest open level shows them. */
export function ToastSlot({ level }: { level: number }) {
  const register = useContext(SlotContext);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? register(ref.current, level) : undefined), [register, level]);
  return <div className="toast-slot" ref={ref} />;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const nextId = useRef(1);
  const push = useCallback((text: string, kind: Toast['kind']) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 5000);
  }, []);
  const toast = useMemo(() => ({ say: (text: string) => push(text, 'info'), fail: (err: unknown) => push(err instanceof Error ? err.message : 'Something went wrong.', 'error') }), [push]);
  const register = useCallback((el: HTMLElement, level: number) => {
    setSlots((all) => [...all, { el, level }]);
    return () => setSlots((all) => all.filter((s) => s.el !== el));
  }, []);
  // The last one opened at the highest level.
  const slot = slots.reduce<Slot | null>((best, s) => (!best || s.level >= best.level ? s : best), null);

  const list = toasts.map((t) => (
    <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
      <span className="grow">{t.text}</span>
      <button type="button" className="btn" onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}>
        Dismiss
      </button>
    </div>
  ));
  return (
    <ToastContext.Provider value={toast}>
      <SlotContext.Provider value={register}>{children}</SlotContext.Provider>
      {slot ? createPortal(list, slot.el) : <div className="toasts">{list}</div>}
      {/* Read out by screen readers wherever the toast is drawn. Always present, so nothing is missed. */}
      <div className="visually-hidden" role="status" aria-live="polite">
        {toasts.map((t) => (
          <p key={t.id}>{t.text}</p>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
