'use client';
// People: the list, adding someone by hand, and one person's record. A person can be hidden from
// Members in need (the board's people without a calling) with a note, and shown again with one.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, useToast } from '../../ui/api';
import { Badge, Dialog, Icon, SidePanel } from '../../ui/components';
import { SearchBox, matches, useFocusOnOpen, useReturnFocus } from './helpers';
import s from './directory.module.css';
import { dayText, whenText, type DirPerson, type PersonRecord, type TabProps } from './types';

export function PeopleTab({ dir, change, canEdit }: TabProps) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hiddenOnly, setHiddenOnly] = useState(false);

  const callingsOf = useMemo(() => {
    const title = new Map(dir.callings.map((c) => [c.id, c.title]));
    const out = new Map<string, string[]>();
    for (const a of dir.assignments) out.set(a.personId, [...(out.get(a.personId) ?? []), title.get(a.callingId) ?? 'A calling']);
    return out;
  }, [dir]);
  // Active people first; the API already sorts by name.
  const people = useMemo(() => [...dir.people.filter((p) => p.active), ...dir.people.filter((p) => !p.active)], [dir.people]);
  const hiddenCount = dir.people.filter((p) => p.hiddenFromNeed).length;
  const onlyHidden = hiddenOnly && hiddenCount > 0;
  const shown = people.filter((p) => (!onlyHidden || p.hiddenFromNeed) && matches(q, p.name, p.notes, p.hiddenNote, ...(callingsOf.get(p.id) ?? [])));
  const inactive = dir.people.filter((p) => !p.active).length;
  const open = dir.people.find((p) => p.id === openId) ?? null;

  return (
    <div className={s.narrow}>
      <div className={s.toolbar}>
        <div className="grow">
          <SearchBox label="Search people" value={q} onChange={setQ} />
        </div>
        {canEdit ? (
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" /> Add person
          </button>
        ) : null}
        {hiddenCount ? (
          <button type="button" className="btn" aria-pressed={onlyHidden} onClick={() => setHiddenOnly((v) => !v)}>
            {onlyHidden ? 'Show everyone' : `Hidden from Members in need · ${hiddenCount}`}
          </button>
        ) : null}
      </div>
      <p className="sub">
        {onlyHidden
          ? 'Hidden from Members in need on the board. Open someone to see why, or to show them again.'
          : `${dir.people.length - inactive} people${inactive ? ` · ${inactive} inactive` : ''}${hiddenCount ? ` · ${hiddenCount} hidden from Members in need` : ''}`}
      </p>
      {shown.length === 0 ? <div className="empty">{q.trim() ? `No one matches “${q}”.` : 'No people yet. Add someone, or import a ward file.'}</div> : null}
      <ul className={s.rows}>
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" className={`${s.rowBtn} ${p.active ? '' : s.inactive}`} aria-current={p.id === openId ? 'true' : undefined} onClick={() => setOpenId(p.id)}>
              <span className={s.rowText}>
                <span className={s.rowTitle}>{p.name}</span>
                <span className="sub">{callingsOf.get(p.id)?.join(', ') ?? 'No calling'}</span>
              </span>
              {p.hiddenFromNeed ? <Badge>Hidden from Members in need</Badge> : null}
              {p.active ? null : <Badge>Inactive</Badge>}
              <Icon name="chevron" />
            </button>
          </li>
        ))}
      </ul>
      {adding ? (
        <AddPersonDialog
          onClose={() => setAdding(false)}
          onAdd={async (name, notes) => {
            let id: string | null = null;
            const ok = await change(async () => {
              id = (await api<{ id: string }>('POST', 'people', { name, notes })).id;
            }, `${name} was added.`);
            if (ok && id) setOpenId(id);
            return ok;
          }}
        />
      ) : null}
      {open ? <PersonEditor key={open.id} person={open} dir={dir} change={change} canEdit={canEdit} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function AddPersonDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (name: string, notes: string) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useFocusOnOpen<HTMLInputElement>();
  useReturnFocus();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const ok = await onAdd(name.trim(), notes.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title="Add person"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="add-person" className="btn primary" disabled={busy || !name.trim()}>
            Add person
          </button>
        </>
      }
    >
      <form id="add-person" className="stack" style={{ gap: 16 }} onSubmit={submit}>
        <div className="field">
          <label htmlFor="add-person-name">Name</label>
          <input id="add-person-name" ref={first} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="off" required />
        </div>
        <div className="field">
          <label htmlFor="add-person-notes">Notes (optional)</label>
          <textarea id="add-person-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
        </div>
      </form>
    </Dialog>
  );
}

interface PersonEditorProps extends Pick<TabProps, 'dir' | 'change' | 'canEdit'> {
  person: DirPerson;
  onClose: () => void;
}

/** One person's record: details, current callings, notes and history. */
function PersonEditor({ person, dir, change, canEdit, onClose }: PersonEditorProps) {
  const toast = useToast();
  const [record, setRecord] = useState<PersonRecord | null>(null);
  const [name, setName] = useState(person.name);
  const [notes, setNotes] = useState(person.notes);
  const [active, setActive] = useState(person.active);
  const [ending, setEnding] = useState<string | null>(null);
  const [callingId, setCallingId] = useState('');
  const [since, setSince] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [hiding, setHiding] = useState(false);
  useReturnFocus();
  // Focus moves into the panel so keyboard and screen reader users land on the record, not behind it.
  const top = useFocusOnOpen<HTMLDivElement>();

  const load = useCallback(async () => {
    try {
      setRecord(await api<PersonRecord>('GET', `people/${encodeURIComponent(person.id)}`));
    } catch (err) {
      toast.fail(err);
    }
  }, [person.id, toast]);
  useEffect(() => {
    void load();
  }, [load]);

  /** One change at a time; the record is read again after each. */
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    const ok = await change(fn, done);
    if (ok) await load();
    setBusy(false);
    return ok;
  };

  const current = record?.callings.filter((c) => !c.ended) ?? [];
  const earlier = record?.callings.filter((c) => c.ended) ?? [];
  const holding = new Set(current.map((c) => c.callingId));
  const dirty = name.trim() !== person.name || notes !== person.notes || active !== person.active;
  const groups = dir.organizations.map((o) => ({ ...o, callings: dir.callings.filter((c) => c.organizationId === o.id && c.active && !holding.has(c.id)) })).filter((o) => o.callings.length);
  const servingIn = useMemo(() => {
    const names = new Map(dir.people.map((p) => [p.id, p.name]));
    const out = new Map<string, string[]>();
    for (const a of dir.assignments) out.set(a.callingId, [...(out.get(a.callingId) ?? []), names.get(a.personId) ?? 'Someone']);
    return out;
  }, [dir]);
  const id = `person-${person.id}`;

  return (
    <SidePanel title={person.name} subtitle={person.active ? (current.length ? current.map((c) => c.title).join(', ') : record ? 'No calling' : null) : 'Inactive'} onClose={onClose}>
      <div ref={top} tabIndex={-1} className={s.focusTarget} role="group" aria-label={`${person.name}, record`}>
        {canEdit ? (
          <form
            className="stack"
            style={{ gap: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => api('PATCH', `people/${encodeURIComponent(person.id)}`, { name: name.trim(), notes, active }), `${name.trim()} was saved.`);
            }}
          >
            <div className="field">
              <label htmlFor={`${id}-name`}>Name</label>
              <input id={`${id}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="off" required />
            </div>
            <div className="field">
              <label htmlFor={`${id}-notes`}>Notes</label>
              <textarea id={`${id}-notes`} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
            </div>
            <label className="check">
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span>
                Active
                <span className="sub"> · untick for someone who has moved away; they stop being offered when proposing</span>
              </span>
            </label>
            <div>
              <button type="submit" className="btn primary" disabled={busy || !dirty || !name.trim()}>
                Save changes
              </button>
            </div>
          </form>
        ) : (
          <div className="stack" style={{ gap: 4 }}>
            <span className="label">Notes</span>
            <p className={s.readText}>{person.notes || 'No notes.'}</p>
          </div>
        )}
      </div>

      <section className={s.section} aria-labelledby={`${id}-need`}>
        <h3 id={`${id}-need`}>Members in need</h3>
        {person.hiddenFromNeed ? (
          <div className="notice" role="status">
            <div className="stack" style={{ gap: 4 }}>
              <p>
                <strong>Hidden from Members in need.</strong> {person.name} is not listed with the people without a calling on the board until shown again.
              </p>
              {person.hiddenNote ? <p className={s.readText}>Why: {person.hiddenNote}</p> : null}
            </div>
          </div>
        ) : (
          <p className="sub">
            {person.name} is listed in Members in need on the board whenever they have no calling. Hide them there when now is not the time, for example during an illness or a move.
          </p>
        )}
        {canEdit ? (
          <div>
            <button type="button" className="btn" disabled={busy} onClick={() => setHiding(true)}>
              {person.hiddenFromNeed ? 'Show again in Members in need' : 'Hide from Members in need'}
            </button>
          </div>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby={`${id}-current`}>
        <h3 id={`${id}-current`}>Current callings</h3>
        {!record ? <p className="sub">Loading…</p> : current.length === 0 ? <p className="sub">None recorded.</p> : null}
        <ul className={s.plain}>
          {current.map((c) => (
            <li key={c.assignmentId} className={s.item}>
              <div className={s.itemRow}>
                <span className={s.rowText}>
                  <span className={s.rowTitle}>{c.title}</span>
                  <span className="sub">{c.since ? `Since ${dayText(c.since)}` : 'Start date not recorded'}</span>
                </span>
                {canEdit && ending !== c.assignmentId ? (
                  <button type="button" className="btn" onClick={() => setEnding(c.assignmentId)}>
                    End<span className="visually-hidden"> {c.title}</span>
                  </button>
                ) : null}
              </div>
              {ending === c.assignmentId ? (
                <div className="notice warn" role="group" aria-label={`End ${c.title}?`}>
                  <div className="stack" style={{ gap: 10 }}>
                    <p>
                      <strong>
                        Record that {person.name} no longer serves as {c.title}?
                      </strong>
                    </p>
                    <p>This is for correcting the record, for example when the tracker is out of date. Nothing is announced and no release appears on the board.</p>
                    <p>A real release goes through the board, so it is extended, announced and recorded. Start it from Start instead.</p>
                    <div className="row wrap">
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={async () => {
                          if (await run(() => api('POST', `assignments/${encodeURIComponent(c.assignmentId)}/end`, {}), `${person.name} is no longer recorded as ${c.title}.`)) setEnding(null);
                        }}
                      >
                        End it in the record
                      </button>
                      <button type="button" className="btn" onClick={() => setEnding(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit && record ? (
          <form
            className={s.addBox}
            onSubmit={async (e) => {
              e.preventDefault();
              const title = dir.callings.find((c) => c.id === callingId)?.title ?? 'that calling';
              if (await run(() => api('POST', 'assignments', { personId: person.id, callingId, ...(since ? { startedOn: since } : {}) }), `${person.name} is recorded as ${title}.`)) {
                setCallingId('');
                setSince('');
              }
            }}
          >
            <h4 className={s.addHead}>Add a current calling</h4>
            <p className="sub">For a calling {person.name} already holds. A new call starts on Start and moves through the board.</p>
            <div className="field">
              <label htmlFor={`${id}-calling`}>Calling</label>
              <select id={`${id}-calling`} className="input" value={callingId} onChange={(e) => setCallingId(e.target.value)} required>
                <option value="">Choose a calling</option>
                {groups.map((o) => (
                  <optgroup key={o.id} label={o.name}>
                    {o.callings.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                        {servingIn.get(c.id)?.length ? ` (${c.multiple ? 'shared' : 'filled'}: ${servingIn.get(c.id)!.join(', ')})` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`${id}-since`}>Serving since (optional)</label>
              <input id={`${id}-since`} className="input" type="date" value={since} onChange={(e) => setSince(e.target.value)} />
            </div>
            <div>
              <button type="submit" className="btn" disabled={busy || !callingId}>
                Add current calling
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {earlier.length ? (
        <section className={s.section} aria-labelledby={`${id}-earlier`}>
          <h3 id={`${id}-earlier`}>Earlier callings</h3>
          <ul className={s.plain}>
            {earlier.map((c) => (
              <li key={c.assignmentId} className={s.item}>
                <span className={s.rowTitle}>{c.title}</span>
                <span className="sub">
                  {c.since ? `${dayText(c.since)} to ` : 'Until '}
                  {dayText(c.ended)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className={s.section} aria-labelledby={`${id}-record`}>
        <h3 id={`${id}-record`}>Notes on the record</h3>
        {record && record.recordNotes.length === 0 ? <p className="sub">No notes yet. A declined call is noted here with its reason.</p> : null}
        <ul className={s.plain}>
          {record?.recordNotes.map((n) => (
            <li key={n.id} className={s.item}>
              <span>
                {n.kind === 'declined' ? (
                  <>
                    <Badge warn>Declined</Badge>{' '}
                  </>
                ) : null}
                {n.body}
              </span>
              <span className="sub">
                {n.by} · {whenText(n.at)}
              </span>
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => api('POST', `people/${encodeURIComponent(person.id)}/notes`, { body: note.trim() }), 'The note was added.')) setNote('');
            }}
          >
            <div className="field">
              <label htmlFor={`${id}-note`}>Add a note</label>
              <textarea id={`${id}-note`} className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
            </div>
            <div>
              <button type="submit" className="btn" disabled={busy || !note.trim()}>
                Add note
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby={`${id}-history`}>
        <h3 id={`${id}-history`}>History</h3>
        {record && record.history.length === 0 ? <p className="sub">Nothing yet.</p> : null}
        <ul className={s.plain}>
          {record?.history.map((h) => (
            <li key={h.id} className={s.item}>
              <span>{h.summary}</span>
              <span className="sub">
                {h.actor} · {whenText(h.at)}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {hiding ? (
        <HideDialog
          person={person}
          onClose={() => setHiding(false)}
          onSave={(why) =>
            run(
              () => api('POST', `people/${encodeURIComponent(person.id)}/${person.hiddenFromNeed ? 'unhide' : 'hide'}`, { note: why }),
              person.hiddenFromNeed ? `${person.name} is shown in Members in need again.` : `${person.name} is hidden from Members in need.`,
            )
          }
        />
      ) : null}
    </SidePanel>
  );
}

/** Hiding a person from Members in need, or showing them again. Either way a note says why. */
function HideDialog({ person, onClose, onSave }: { person: DirPerson; onClose: () => void; onSave: (note: string) => Promise<boolean> }) {
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useFocusOnOpen<HTMLTextAreaElement>();
  useReturnFocus();
  const showing = person.hiddenFromNeed;
  const fieldId = `hide-${person.id}-why`;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!why.trim()) return;
    setBusy(true);
    const ok = await onSave(why.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={showing ? `Show ${person.name} again?` : `Hide ${person.name}?`}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={`${fieldId}-form`} className="btn primary" disabled={busy || !why.trim()}>
            {showing ? 'Show again' : 'Hide'}
          </button>
        </>
      }
    >
      <form id={`${fieldId}-form`} className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <p className="sub">
          {showing
            ? `${person.name} will be listed in Members in need on the board again while they have no calling.`
            : `${person.name} stops being listed in Members in need on the board until someone shows them again here. They can still be proposed for a calling.`}
        </p>
        {showing && person.hiddenNote ? <p className={s.readText}>Hidden because: {person.hiddenNote}</p> : null}
        <div className="field">
          <label htmlFor={fieldId}>Why?</label>
          <textarea id={fieldId} ref={first} className="input" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} required aria-describedby={`${fieldId}-help`} />
          <span id={`${fieldId}-help`} className="sub">
            Required. Kept in {person.name}’s history.
          </span>
        </div>
      </form>
    </Dialog>
  );
}
