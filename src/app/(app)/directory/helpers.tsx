'use client';
// Small pieces the Directory tabs share: search, and focus handling for dialogs and the side panel.
import { useEffect, useRef } from 'react';
import { Icon } from '../../ui/components';
import s from './directory.module.css';

/** True when every word of the query is found in at least one of the fields. An empty query matches everything. */
export function matches(q: string, ...fields: (string | null | undefined)[]): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fields.filter(Boolean).join('\n').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Put the returned ref on the element that should have focus when a dialog or panel opens. */
export function useFocusOnOpen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

/** When a dialog or panel closes, focus goes back to the control that opened it. */
export function useReturnFocus() {
  // Read while rendering: by the time effects run, focus may already have moved.
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);
  useEffect(() => {
    const el = opener.current;
    return () => {
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    };
  }, []);
}

export function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={s.search}>
      <span className="visually-hidden">{label}</span>
      <Icon name="search" />
      <input className="input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} autoComplete="off" />
    </label>
  );
}
