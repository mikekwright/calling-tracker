'use client';
// Asked when a move needs someone responsible and nobody has been chosen yet.
import Link from 'next/link';
import { useId, useState } from 'react';
import { Dialog } from '../../ui/components';
import type { Leader } from '../../ui/api';
import type { LeaderGroup } from './model';

export function WhoDialog({
  leaders,
  group,
  message,
  askAppointment,
  onChoose,
  onClose,
}: {
  leaders: Leader[];
  group: LeaderGroup;
  message: string;
  askAppointment: boolean;
  onChoose: (leaderId: string, appointmentAt: string) => Promise<void>;
  onClose: () => void;
}) {
  const formId = useId();
  const [leaderId, setLeaderId] = useState('');
  const [appointmentAt, setAppointmentAt] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      title="Who?"
      width={460}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={!leaderId || busy}>
            Move
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="stack"
        style={{ gap: 16 }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!leaderId || busy) return;
          setBusy(true);
          await onChoose(leaderId, appointmentAt.trim());
          setBusy(false);
        }}
      >
        <p>{message}</p>
        {leaders.length ? (
          <fieldset className="bd-fieldset">
            <legend className="label">{group === 'recording' ? 'Recording group' : 'Extends calls and sets apart'}</legend>
            {leaders.map((l) => (
              <label key={l.id} className={`bd-option ${leaderId === l.id ? 'on' : ''}`}>
                <input type="radio" name="leader" value={l.id} checked={leaderId === l.id} onChange={() => setLeaderId(l.id)} />
                <span>{l.name}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <div className="notice warn">
            <span>
              Nobody is in this group yet. Add someone in the <Link href="/directory">Directory</Link>, then try again.
            </span>
          </div>
        )}
        {askAppointment && leaders.length ? (
          <div className="field">
            <label htmlFor={`${formId}-when`}>Appointment (optional)</label>
            <input id={`${formId}-when`} className="input" maxLength={100} placeholder="Wed 7:00 pm" value={appointmentAt} onChange={(e) => setAppointmentAt(e.target.value)} />
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
