'use client';
// What happened at the visit: accepted, accepted but hold, still thinking, or declined.
import { useId, useState } from 'react';
import { api, useBoard, type Board, type BoardChange } from '../../ui/api';
import { Avatar, Chip, Dialog, Icon } from '../../ui/components';
import { firstName } from './model';

export type ResponsePreset = 'accepted' | 'declined';
type Choice = 'accepted' | 'later' | 'declined';

export function ResponseDialog({ board, changes, preset, onClose }: { board: Board; changes: BoardChange[]; preset?: ResponsePreset; onClose: () => void }) {
  const { act } = useBoard();
  const formId = useId();
  const person = changes[0];
  const [left, setLeft] = useState<string[]>([]);
  const [choice, setChoice] = useState<Choice | null>(preset ?? null);
  const [later, setLater] = useState<'hold' | 'thinking'>('hold');
  const [announceOn, setAnnounceOn] = useState(changes.find((c) => c.announceOn)?.announceOn ?? '');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  /** Releases to cancel with a declined call. Their own are offered ticked; someone else's is their choice to add. */
  const [cancel, setCancel] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const selected = changes.filter((c) => !left.includes(c.id));
  const calls = selected.filter((c) => c.kind === 'call');
  const anyCall = changes.some((c) => c.kind === 'call');
  // Releases that were started together with a call being declined: the person's own, and the one of whoever they would replace.
  const groups = new Set(calls.map((c) => c.groupId));
  const tied = board.changes.filter((c) => c.kind === 'release' && c.status === 'active' && groups.has(c.groupId)).sort((a, b) => Number(b.personId === person.personId) - Number(a.personId === person.personId));
  const cancels = (r: BoardChange) => cancel[r.id] ?? r.personId === person.personId;
  const name = firstName(person.personName);
  const met = changes.find((c) => c.scheduleLeader);

  const outcome = choice === 'later' ? (calls.length ? later : 'hold') : choice;
  const submitLabel = outcome === 'accepted' ? 'Record as accepted' : outcome === 'hold' ? 'Record as on hold' : outcome === 'thinking' ? 'Record as still thinking' : outcome === 'declined' ? 'Record as declined' : 'Record response';
  const blocked = !outcome || !selected.length || (outcome === 'declined' && !calls.length) || ((outcome === 'hold' || outcome === 'thinking') && !note.trim());

  async function submit() {
    if (blocked || busy) return;
    const changeIds = selected.map((c) => c.id);
    setBusy(true);
    const ok =
      outcome === 'declined'
        ? await act(() => api('POST', 'changes/response', { changeIds, outcome, reason: reason.trim(), cancelChangeIds: tied.filter(cancels).map((c) => c.id) }), `Recorded that ${name} declined.`)
        : outcome === 'accepted'
          ? await act(() => api('POST', 'changes/response', { changeIds, outcome, announceOn }), `Recorded that ${name} accepted.`)
          : await act(() => api('POST', 'changes/response', { changeIds, outcome, note: note.trim() }), outcome === 'thinking' ? `Recorded that ${name} is still thinking. On hold in Schedule appointment.` : 'Moved to Ready to announce, on hold.');
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <Dialog
      title={`How did the visit with ${person.personName} go?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={blocked || busy}>
            {submitLabel}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="stack"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {changes.length > 1 ? (
          <fieldset className="bd-fieldset">
            <legend className="label">This answer covers</legend>
            {changes.map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={!left.includes(c.id)} onChange={(e) => setLeft((l) => (e.target.checked ? l.filter((x) => x !== c.id) : [...l, c.id]))} />
                <Chip kind={c.kind} word>
                  {c.callingTitle}
                </Chip>
              </label>
            ))}
          </fieldset>
        ) : (
          <div className="row wrap">
            <Chip kind={person.kind} word>
              {person.callingTitle}
            </Chip>
          </div>
        )}
        {met?.scheduleLeader ? (
          <div className="row sub">
            <Avatar name={met.scheduleLeader.name} small />
            <span>
              {met.scheduleLeader.name} met with {name}
              {met.appointmentAt ? ` · ${met.appointmentAt}` : ''}
            </span>
          </div>
        ) : null}

        <fieldset className="bd-fieldset" style={{ gap: 10 }}>
          <legend className="visually-hidden">What happened</legend>

          <div className={`bd-choice ${choice === 'accepted' ? 'on' : ''}`}>
            <label className="bd-choice-head">
              <input type="radio" name="outcome" checked={choice === 'accepted'} onChange={() => setChoice('accepted')} />
              <span className="stack" style={{ gap: 2 }}>
                <strong>Accepted, ready to announce</strong>
                <span className="sub">Goes to Ready to announce.</span>
              </span>
            </label>
            {choice === 'accepted' ? (
              <div className="bd-choice-body">
                <div className="field">
                  <label htmlFor={`${formId}-announce`}>Announce on (optional)</label>
                  <input id={`${formId}-announce`} type="date" className="input" value={announceOn} onChange={(e) => setAnnounceOn(e.target.value)} />
                </div>
              </div>
            ) : null}
          </div>

          <div className={`bd-choice ${choice === 'later' ? 'on' : ''}`}>
            <label className="bd-choice-head">
              <input type="radio" name="outcome" checked={choice === 'later'} onChange={() => setChoice('later')} />
              <span className="stack" style={{ gap: 2 }}>
                <strong>Accepted but hold, or still thinking</strong>
                <span className="sub">Goes on hold with a note. Nothing can change until it is taken off hold.</span>
              </span>
            </label>
            {choice === 'later' ? (
              <div className="bd-choice-body">
                {calls.length ? (
                  <fieldset className="bd-fieldset">
                    <legend className="visually-hidden">Which one</legend>
                    <label className="check">
                      <input type="radio" name="later" checked={later === 'hold'} onChange={() => setLater('hold')} />
                      <span>Accepted, but hold (goes to Ready to announce, on hold)</span>
                    </label>
                    <label className="check">
                      <input type="radio" name="later" checked={later === 'thinking'} onChange={() => setLater('thinking')} />
                      <span>Still thinking about it (stays in Schedule appointment, on hold)</span>
                    </label>
                  </fieldset>
                ) : null}
                <div className="field">
                  <label htmlFor={`${formId}-note`}>Why is this on hold? (shown on the card)</label>
                  <input id={`${formId}-note`} className="input" required maxLength={300} placeholder="Hold until a replacement is ready" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              </div>
            ) : null}
          </div>

          {anyCall ? (
            <div className={`bd-choice ${choice === 'declined' ? 'on' : ''}`}>
              <label className="bd-choice-head">
                <input type="radio" name="outcome" checked={choice === 'declined'} onChange={() => setChoice('declined')} />
                <span className="stack" style={{ gap: 2 }}>
                  <strong>Declined</strong>
                  <span className="sub">The calling goes back to Open callings.</span>
                </span>
              </label>
              {choice === 'declined' ? (
                <div className="bd-choice-body">
                  <div className="field">
                    <label htmlFor={`${formId}-why`}>Why (kept on their record)</label>
                    <input id={`${formId}-why`} className="input" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </div>
                  {calls.length ? (
                    <ul className="bd-effects">
                      {calls.map((c) => (
                        <li key={c.id}>
                          <Icon name="check" />
                          <span>{c.callingTitle} goes back to Open callings.</span>
                        </li>
                      ))}
                      <li>
                        <Icon name="check" />
                        <span>
                          {name} cannot be proposed for {calls.length === 1 ? 'it' : 'them'} again.
                        </span>
                      </li>
                      <li>
                        <Icon name="check" />
                        <span>The note is saved on their record.</span>
                      </li>
                    </ul>
                  ) : (
                    <div className="notice warn">
                      <span>Only a call can be declined. Tick the call this answer covers.</span>
                    </div>
                  )}
                  {tied.map((r) => (
                    <label key={r.id} className="check">
                      <input type="checkbox" checked={cancels(r)} onChange={(e) => setCancel((k) => ({ ...k, [r.id]: e.target.checked }))} />
                      <span>
                        Also cancel {r.personId === person.personId ? 'their' : `${r.personName}’s`} release as {r.callingTitle}
                      </span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </fieldset>
      </form>
    </Dialog>
  );
}
