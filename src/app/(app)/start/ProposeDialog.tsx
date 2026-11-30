'use client';
// Proposing one person for one calling. Give it a person, a calling, both or neither;
// whatever is missing it asks for first. "Add as candidate" only lists the person under
// the calling; "Select now" also puts the call (and its releases) on the board.
import { useId, useState } from 'react';
import { api, useBoard, useToast } from '../../ui/api';
import { Dialog, Icon } from '../../ui/components';
import { callingBusy, firstName, personBlock, sinceText, useReturnFocus } from './helpers';
import { CallingPicker, PersonPicker, Serving } from './pickers';
import s from './start.module.css';

export interface ProposeDialogProps {
  /** The person being proposed. Leave out to have the dialog ask. */
  personId?: string | null;
  /** The calling they are proposed for. Leave out to have the dialog ask. */
  callingId?: string | null;
  onClose: () => void;
  /** Called after the proposal is saved; `selected` is true when it also went on the board. */
  onDone?: (result: { proposalId: string; selected: boolean }) => void;
}

export function ProposeDialog({ personId: givenPerson, callingId: givenCalling, onClose, onDone }: ProposeDialogProps) {
  const { board, act, refresh } = useBoard();
  const toast = useToast();
  const [personId, setPersonId] = useState<string | null>(givenPerson ?? null);
  const [callingId, setCallingId] = useState<string | null>(givenCalling ?? null);
  const [releases, setReleases] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  useReturnFocus();
  if (!board) return null;

  const person = board.people.find((p) => p.id === personId) ?? null;
  const calling = board.callings.find((c) => c.id === callingId) ?? null;
  const title = 'Propose for a calling';

  if (!person) {
    return (
      <Dialog key="person" title={title} onClose={onClose} width={560}>
        <p>{calling ? `Who could serve as ${calling.title}?` : 'Who are you proposing?'}</p>
        <PersonPicker
          people={board.people}
          autoFocus
          blocked={calling ? (p) => personBlock(board, calling.id, p) : undefined}
          onPick={(p) => {
            setPersonId(p.id);
            setReleases([]);
          }}
        />
      </Dialog>
    );
  }
  if (!calling) {
    return (
      <Dialog key="calling" title={title} onClose={onClose} width={560}>
        <p>Which calling for {person.name}?</p>
        <CallingPicker callings={board.callings} openIds={board.openings.map((o) => o.callingId)} autoFocus blocked={(c) => personBlock(board, c.id, person) ?? callingBusy(board, c)} onPick={(c) => setCallingId(c.id)} />
      </Dialog>
    );
  }

  const first = firstName(person.name);
  const holder = calling.seat === 'filled' ? calling.holders[0] : undefined;
  const current = person.callings.filter((c) => c.callingId !== calling.id);
  // A shared calling: others already serving may be released too. A suggestion only, unticked;
  // each release is its own card on the board, not tied to this call.
  const others = calling.seat === 'shared' ? calling.holders.filter((h) => h.personId !== person.id) : [];
  const side = current.length > 0 || others.length > 0;
  const toggle = (assignmentId: string, on: boolean) => setReleases((all) => (on ? [...all, assignmentId] : all.filter((id) => id !== assignmentId)));
  const refusal = personBlock(board, calling.id, person) ?? callingBusy(board, calling);
  const startStage = board.stages[0]?.name ?? 'the first stage';

  const submit = async (selectNow: boolean) => {
    setBusy(true);
    let proposalId = '';
    const ok = await act(
      async () => {
        const made = await api<{ id: string }>('POST', 'proposals', { personId: person.id, callingId: calling.id, releaseAssignmentIds: releases });
        proposalId = made.id;
        return selectNow ? api('POST', `proposals/${made.id}/select`) : made;
      },
      selectNow ? `${person.name} was selected for ${calling.title}. It is on the board in ${startStage}.` : `${person.name} is now a candidate for ${calling.title}.`,
    );
    setBusy(false);
    if (ok) {
      onDone?.({ proposalId, selected: selectNow });
      onClose();
    } else if (proposalId) {
      // Saved as a candidate, but the selection was refused (the refusal is already on screen).
      await refresh().catch(() => {});
      toast.say(`${person.name} was added as a candidate for ${calling.title}, but not selected.`);
      onDone?.({ proposalId, selected: false });
      onClose();
    }
  };

  return (
    <Dialog
      key="form"
      title={title}
      onClose={onClose}
      width={side ? 820 : 560}
      footer={
        <>
          <p className={`sub ${s.footNote}`}>
            “Add as candidate” lists {first} under the calling and nothing moves yet. “Select now” also puts the call on the board in {startStage}.
          </p>
          <button type="button" className="btn" onClick={() => submit(false)} disabled={busy || !!refusal}>
            Add as candidate
          </button>
          <button type="button" className="btn primary" onClick={() => submit(true)} disabled={busy || !!refusal}>
            Select now
          </button>
        </>
      }
    >
      <div className={side ? s.proposeGrid : 'stack'} style={{ gap: 16 }}>
        <div className="stack" style={{ gap: 16 }}>
          <div className="field">
            <span className="field-label" id={`${fieldId}-person`}>
              Person
            </span>
            <div className={s.fieldBox} role="group" aria-labelledby={`${fieldId}-person`}>
              <span className={s.fieldValue}>{person.name}</span>
              <button
                type="button"
                className="btn bare"
                onClick={() => {
                  setPersonId(null);
                  setReleases([]);
                }}
              >
                Change<span className="visually-hidden"> person</span>
              </button>
            </div>
          </div>
          <div className="field">
            <span className="field-label" id={`${fieldId}-calling`}>
              Calling
            </span>
            <div className={s.fieldBox} role="group" aria-labelledby={`${fieldId}-calling`}>
              <span className={s.fieldValue}>
                {calling.title}
                <span className="sub"> · {calling.organization}</span>
              </span>
              <button
                type="button"
                className="btn bare"
                onClick={() => {
                  setCallingId(null);
                  setReleases((all) => all.filter((id) => person.callings.some((c) => c.assignmentId === id)));
                }}
              >
                Change<span className="visually-hidden"> calling</span>
              </button>
              <span className={s.fieldSeat}>
                <Serving calling={calling} />
              </span>
            </div>
          </div>
          {refusal ? (
            <div className="notice warn" role="alert">
              <span className={s.noticeIcon}>
                <Icon name="alert" />
              </span>
              <div className="stack" style={{ gap: 2 }}>
                <p>
                  {person.name} cannot be proposed for {calling.title}.
                </p>
                <p className="sub">{refusal}</p>
              </div>
            </div>
          ) : holder ? (
            <div className="notice release">
              <span className={s.noticeIcon}>
                <Icon name="person" />
              </span>
              <p>
                {holder.releasing
                  ? `${holder.name} is serving as ${calling.title}, and a release for ${firstName(holder.name)} is already on the board.`
                  : `${holder.name} is serving as ${calling.title}. If ${first} is selected, a release for ${firstName(holder.name)} goes on the board with it.`}
              </p>
            </div>
          ) : calling.seat === 'shared' ? (
            <p className="sub">Several people serve as {calling.title}. The others keep serving alongside{others.length ? ' unless you tick one to release' : ''}.</p>
          ) : null}
        </div>
        {side ? (
          <div className="stack" style={{ gap: 16 }}>
            {current.length ? (
              <fieldset className={s.releaseSet}>
                <legend className={s.releaseLegend}>
                  <Icon name="release" /> Also release {first} from (optional)
                </legend>
                <div className={s.releaseList}>
                  {current.map((c) => {
                    const checked = releases.includes(c.assignmentId);
                    return (
                      <label key={c.assignmentId} className={`check ${s.releaseItem}`}>
                        <input type="checkbox" checked={checked} disabled={c.releasing} onChange={(e) => toggle(c.assignmentId, e.target.checked)} />
                        <span className="stack" style={{ gap: 0 }}>
                          <span className={s.pickTitle}>{c.title}</span>
                          <span className="sub">
                            {sinceText(c.since)} · {c.releasing ? 'a release is already on the board' : checked ? 'would be released' : 'keeps this one'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
            {others.length ? (
              <fieldset className={s.releaseSet}>
                <legend className={s.releaseLegend}>
                  <Icon name="release" /> Also release from {calling.title} (optional)
                </legend>
                <p className="sub">Each one ticked starts its own release on the board, moved on its own.</p>
                <div className={s.releaseList}>
                  {others.map((h) => {
                    const checked = releases.includes(h.assignmentId);
                    return (
                      <label key={h.assignmentId} className={`check ${s.releaseItem}`}>
                        <input type="checkbox" checked={checked} disabled={h.releasing} onChange={(e) => toggle(h.assignmentId, e.target.checked)} />
                        <span className="stack" style={{ gap: 0 }}>
                          <span className={s.pickTitle}>Also release {h.name}</span>
                          <span className="sub">
                            {sinceText(h.since)} · {h.releasing ? 'a release is already on the board' : checked ? `released when ${first} is selected` : 'keeps serving'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
