'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Dialog } from '../../ui/components';
import { useFocusOnOpen, useReturnFocus } from '../start/helpers';

/** A one-field dialog, used for adding an organization and for renaming an assignee. */
export function NameDialog({ title, label, action, initial = '', onSave, onClose, children }: { title: string; label: string; action: string; initial?: string; onSave: (name: string) => Promise<boolean>; onClose: () => void; children?: ReactNode }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const first = useFocusOnOpen<HTMLInputElement>();
  useReturnFocus();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const ok = await onSave(name.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="name-dialog" className="btn primary" disabled={busy || !name.trim() || name.trim() === initial}>
            {action}
          </button>
        </>
      }
    >
      <form id="name-dialog" className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <div className="field">
          <label htmlFor="name-dialog-name">{label}</label>
          <input id="name-dialog-name" ref={first} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="off" required />
        </div>
        {children}
      </form>
    </Dialog>
  );
}
