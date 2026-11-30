'use client';
// Create release: the button at the top right of the board and its dialog. Pick the person (type to
// search), then one of their current callings; the release goes into Pray to confirm in the release
// lane. A one-person calling with nobody in Proposals or being called goes into Proposals by itself
// (the server does that).
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, useBoard, type Board } from '../../ui/api';
import { Dialog, Icon } from '../../ui/components';
import { Picker, type PickerOption } from './Picker';
import { releaseChoices, releaseDoneText, releasePeopleOptions } from './start';
import './start.css';

export function CreateReleaseButton() {
  const { board } = useBoard();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn primary fb-action" disabled={!board} onClick={() => setOpen(true)}>
        <Icon name="release" />
        Create release
      </button>
      {open && board ? <CreateReleaseDialog board={board} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function CreateReleaseDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { act } = useBoard();
  const [personId, setPersonId] = useState<string | null>(null);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const people = useMemo(() => releasePeopleOptions(board), [board]);
  const person = board.people.find((p) => p.id === personId) ?? null;
  const choices = useMemo(() => (personId ? releaseChoices(board, personId) : []), [board, personId]);
  const choice = choices.find((c) => c.assignmentId === assignmentId && !c.disabled) ?? null;
  const stage = board.stages[0]?.name ?? 'Pray to confirm';
  const group = useId();
  const pickerRef = useRef<HTMLInputElement | null>(null);

  // Focus the name field when the dialog opens, and again after "Change" (not on touch screens).
  useEffect(() => {
    if (personId || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const frame = requestAnimationFrame(() => pickerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [personId]);

  const pickPerson = (o: PickerOption) => {
    setPersonId(o.id);
    const open = releaseChoices(board, o.id).filter((c) => !c.disabled);
    // With only one calling to release, it is chosen already.
    setAssignmentId(open.length === 1 ? open[0].assignmentId : null);
  };

  const submit = async () => {
    if (!person || !choice || busy) return;
    setBusy(true);
    const done = releaseDoneText(board, person.name, choice);
    const ok = await act(() => api('POST', 'releases', { personId: person.id, assignmentIds: [choice.assignmentId] }), done);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog
      title="Create release"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!choice || busy} onClick={submit}>
            Add to {stage}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <p className="sub">The release goes into {stage} in the release lane.</p>
        {person ? (
          <div className="field">
            <span className="field-label">Person</span>
            <div className="cr-chosen">
              <strong>{person.name}</strong>
              <button type="button" className="btn bare" onClick={() => (setPersonId(null), setAssignmentId(null))}>
                Change<span className="visually-hidden"> person</span>
              </button>
            </div>
          </div>
        ) : (
          <Picker label="Person" placeholder="Type or choose a name" options={people} onPick={pickPerson} disabled={busy} empty="Nobody has a calling to release" inputRef={pickerRef} />
        )}
        {person ? (
          <fieldset className="st-choose">
            <legend>Which calling is {person.name} released from?</legend>
            {choices.map((c) => (
              <label key={c.assignmentId} className="check st-choice cr-choice">
                <input type="radio" name={group} value={c.assignmentId} checked={assignmentId === c.assignmentId} disabled={c.disabled} onChange={() => setAssignmentId(c.assignmentId)} />
                <span className="st-name-text">
                  <span>{c.title}</span>
                  <span className="sub">{c.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
      </div>
    </Dialog>
  );
}
