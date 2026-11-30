'use client';
// Put a change on hold, or take it off hold. Both need a note, which goes in the history;
// the hold note is shown on the card while it is on hold.
import { useEffect, useId, useRef, useState } from 'react';
import { api, useBoard, type BoardChange } from '../../ui/api';
import { Dialog } from '../../ui/components';
import { describe } from './model';

export function HoldDialog({ change: c, onClose }: { change: BoardChange; onClose: () => void }) {
  const { act } = useBoard();
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const off = c.onHold;
  useEffect(() => field.current?.focus(), []);

  return (
    <Dialog
      title={off ? 'Take off hold' : 'Put on hold'}
      width={480}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={id} className="btn primary" disabled={!note.trim() || busy}>
            {off ? 'Take off hold' : 'Put on hold'}
          </button>
        </>
      }
    >
      <form
        id={id}
        className="stack"
        style={{ gap: 12 }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!note.trim() || busy) return;
          setBusy(true);
          const ok = await act(() => api('POST', off ? 'changes/unhold' : 'changes/hold', { changeIds: [c.id], note: note.trim() }), off ? 'Taken off hold.' : 'Put on hold.');
          setBusy(false);
          if (ok) onClose();
        }}
      >
        <p>{describe(c)}</p>
        {off ? (
          <p className="sub">
            On hold: {c.holdNote}
          </p>
        ) : (
          <p className="sub">Nothing about it can change until it is taken off hold.</p>
        )}
        <div className="field">
          <label htmlFor={`${id}-note`}>{off ? 'What changed? (kept in the history)' : 'Why is this on hold? (shown on the card)'}</label>
          <input id={`${id}-note`} ref={field} className="input" required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </form>
    </Dialog>
  );
}
