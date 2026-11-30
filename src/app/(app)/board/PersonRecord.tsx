'use client';
// One person's record: callings now and before, notes (including declines) and history.
import { useCallback, useEffect, useId, useState } from 'react';
import { api, useBoard, useToast } from '../../ui/api';
import { Badge, Dialog } from '../../ui/components';
import { dayLabel, shortDate } from './model';
// The record also opens from the archive, which does not load the board's styles itself.
import './board.css';

interface PersonRecordData {
  id: string;
  name: string;
  notes: string;
  active: boolean;
  callings: { assignmentId: string; callingId: string; title: string; since: string | null; ended: string | null }[];
  recordNotes: { id: string; kind: string; body: string; by: string; at: string }[];
  history: { id: number; at: string; actor: string; summary: string }[];
}

export function PersonRecord({ personId, onClose }: { personId: string; onClose: () => void }) {
  const { board, readOnly } = useBoard();
  const toast = useToast();
  const noteId = useId();
  const [record, setRecord] = useState<PersonRecordData | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const version = board?.version;

  const load = useCallback(async () => {
    try {
      setRecord(await api<PersonRecordData>('GET', `people/${encodeURIComponent(personId)}`));
      setFailed(false);
    } catch (err) {
      setFailed(true);
      toast.fail(err);
    }
  }, [personId, toast]);
  useEffect(() => {
    void load();
  }, [load, version]);

  async function addNote() {
    if (!note.trim() || busy) return;
    setBusy(true);
    try {
      await api('POST', `people/${encodeURIComponent(personId)}/notes`, { body: note.trim() });
      setNote('');
      await load();
      toast.say('Note added.');
    } catch (err) {
      toast.fail(err);
    }
    setBusy(false);
  }

  const name = record?.name ?? board?.people.find((p) => p.id === personId)?.name ?? 'Person';
  const current = record?.callings.filter((c) => !c.ended) ?? [];
  const past = record?.callings.filter((c) => c.ended) ?? [];

  return (
    <Dialog title={name} onClose={onClose} width={600}>
      {!record ? (
        <div className="empty">{failed ? 'This record could not be loaded.' : 'Loading the record…'}</div>
      ) : (
        <>
          {record.notes ? <p className="sub">{record.notes}</p> : null}

          <section className="stack" aria-label="Callings now">
            <h3 className="label">Callings now</h3>
            {current.length ? (
              <ul className="bd-list">
                {current.map((c) => (
                  <li key={c.assignmentId}>
                    <span className="grow">{c.title}</span>
                    <span className="sub">{c.since ? `since ${dayLabel(c.since)}` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sub">No calling right now.</p>
            )}
          </section>

          {past.length ? (
            <section className="stack" aria-label="Past callings">
              <h3 className="label">Past callings</h3>
              <ul className="bd-list">
                {past.map((c) => (
                  <li key={c.assignmentId}>
                    <span className="grow">{c.title}</span>
                    <span className="sub">{c.ended ? `until ${dayLabel(c.ended)}` : ''}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="stack" aria-label="Notes">
            <h3 className="label">Notes</h3>
            {record.recordNotes.length ? (
              <ul className="bd-list">
                {record.recordNotes.map((n) => (
                  <li key={n.id}>
                    <span className="bd-when">{shortDate(n.at)}</span>
                    <span className="grow stack" style={{ gap: 4 }}>
                      <span>{n.body}</span>
                      <span className="row wrap sub">
                        {n.kind === 'declined' ? <Badge>Declined</Badge> : null}
                        <span>{n.by}</span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sub">No notes yet.</p>
            )}
            {readOnly ? null : (
              <form
                className="bd-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addNote();
                }}
              >
                <div className="field grow">
                  <label htmlFor={noteId}>Add note</label>
                  <input id={noteId} className="input" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <button type="submit" className="btn" disabled={!note.trim() || busy}>
                  Add note
                </button>
              </form>
            )}
          </section>

          <section className="stack" aria-label="History">
            <h3 className="label">History</h3>
            <History items={record.history} />
          </section>
        </>
      )}
    </Dialog>
  );
}

export function History({ items }: { items: { id: number; at: string; actor: string; summary: string }[] }) {
  if (!items.length) return <p className="sub">Nothing yet.</p>;
  return (
    <ul className="bd-list plain">
      {items.map((h) => (
        <li key={h.id}>
          <span className="bd-when">{shortDate(h.at)}</span>
          <span className="grow">
            {h.summary} <span className="sub">· {h.actor}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
