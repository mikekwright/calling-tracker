'use client';
// "Remove calling", behind a confirmation that names it. The server refuses, with what to do
// first, while anyone serves in it, a change for it is on the board, or someone is a candidate.
import { useState } from 'react';
import { api, useBoard } from './api';
import { Dialog } from './components';

export interface RemoveCallingDialogProps {
  calling: { id: string; title: string; organization?: string };
  onClose: () => void;
  /** Runs the request; defaults to the board's own. Directory passes one that also reloads it. */
  run?: (fn: () => Promise<unknown>, done: string) => Promise<boolean>;
}

export function RemoveCallingDialog({ calling, onClose, run }: RemoveCallingDialogProps) {
  const { act } = useBoard();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const ok = await (run ?? act)(() => api('POST', `callings/${encodeURIComponent(calling.id)}/remove`), `${calling.title} was removed.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={`Remove ${calling.title}?`}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={go} disabled={busy}>
            Remove calling
          </button>
        </>
      }
    >
      <p>
        <strong>{calling.title}</strong>
        {calling.organization ? ` in ${calling.organization}` : ''} stops being offered anywhere: not in Open callings, not when proposing, not in the directory list.
      </p>
      <p className="sub">Its history is kept. To bring it back, go to Directory, then Callings, and choose “Show removed”.</p>
    </Dialog>
  );
}
