'use client';
// A release with no new calling attached: pick a person, tick what they are released from.
import { useState } from 'react';
import { api, useBoard } from '../../ui/api';
import { Dialog } from '../../ui/components';
import { firstName, sinceText, useReturnFocus } from './helpers';
import { PersonPicker } from './pickers';
import s from './start.module.css';

export function ReleaseDialog({ personId: given, onClose }: { personId?: string | null; onClose: () => void }) {
  const { board, act } = useBoard();
  const [personId, setPersonId] = useState<string | null>(given ?? null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useReturnFocus();
  if (!board) return null;
  const person = board.people.find((p) => p.id === personId) ?? null;

  if (!person) {
    return (
      <Dialog key="person" title="Release someone" onClose={onClose} width={560}>
        <p>Who is being released? Only people serving now are listed.</p>
        <PersonPicker people={board.people.filter((p) => p.callings.length > 0)} autoFocus empty="No one is recorded as serving in a calling yet." onPick={(p) => setPersonId(p.id)} />
      </Dialog>
    );
  }

  const stage = board.stages[0]?.name ?? 'the first stage';
  const submit = async () => {
    setBusy(true);
    const ok = await act(() => api('POST', 'releases', { personId: person.id, assignmentIds: ticked }), `${ticked.length === 1 ? 'A release' : `${ticked.length} releases`} for ${person.name} ${ticked.length === 1 ? 'is' : 'are'} on the board in ${stage}.`);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog
      key="form"
      title="Release someone"
      onClose={onClose}
      width={560}
      footer={
        <>
          <p className={`sub ${s.footNote}`}>Each release goes on the board in {stage}. A one-person calling is added to Open callings.</p>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy || ticked.length === 0}>
            Put on the board
          </button>
        </>
      }
    >
      <div className={s.fieldBox}>
        <span className={s.fieldValue}>{person.name}</span>
        <button
          type="button"
          className="btn bare"
          onClick={() => {
            setPersonId(null);
            setTicked([]);
          }}
        >
          Change<span className="visually-hidden"> person</span>
        </button>
      </div>
      <fieldset className={s.releaseSet}>
        <legend className={s.releaseLegend}>Release {firstName(person.name)} from</legend>
        <div className={s.releaseList}>
          {person.callings.map((c) => (
            <label key={c.assignmentId} className={`check ${s.releaseItem}`}>
              <input type="checkbox" checked={ticked.includes(c.assignmentId)} disabled={c.releasing} onChange={(e) => setTicked((all) => (e.target.checked ? [...all, c.assignmentId] : all.filter((id) => id !== c.assignmentId)))} />
              <span className="stack" style={{ gap: 0 }}>
                <span className={s.pickTitle}>{c.title}</span>
                <span className="sub">{c.releasing ? 'A release is already on the board' : sinceText(c.since)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Dialog>
  );
}
