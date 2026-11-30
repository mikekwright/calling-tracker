'use client';
// Start: who could serve where. Open callings with their candidates on one side,
// people without a calling on the other. Nothing here is on the board until a
// candidate is selected.
import { useState } from 'react';
import { api, useBoard, type Board, type BoardCalling, type BoardOpening } from '../../ui/api';
import { AddCallingDialog } from '../../ui/AddCallingDialog';
import { Avatar, Chip, Dialog, Icon, SeatMark } from '../../ui/components';
import { RemoveCallingDialog } from '../../ui/RemoveCallingDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { ProposeDialog } from './ProposeDialog';
import { ReleaseDialog } from './ReleaseDialog';
import { callingBusy, firstName, matches, openingSeat, useFocusOnOpen, useReturnFocus, type OpeningProposal, type PersonProposal, type PersonWithout } from './helpers';
import { CallingPicker, SearchBox } from './pickers';
import s from './start.module.css';

type Open =
  | { kind: 'propose'; personId?: string; callingId?: string }
  | { kind: 'select'; openingId: string; proposalId: string }
  | { kind: 'vacant'; openingId: string }
  | { kind: 'addOpening' }
  | { kind: 'addCalling' }
  | { kind: 'remove'; openingId: string }
  | { kind: 'release' }
  | null;

export default function StartPage() {
  const { board, user, readOnly, loading, act } = useBoard();
  const isAdmin = user?.role === 'admin';
  const [view, setView] = useState<'openings' | 'people'>('openings');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);

  if (!board) return <div className="empty">{loading ? 'Loading…' : 'The board could not be loaded. Reload the page to try again.'}</div>;

  const people = board.peopleWithoutCalling.filter((p) => matches(q, p.name, p.notes));
  const selecting = open?.kind === 'select' ? board.openings.find((o) => o.id === open.openingId) : undefined;
  const selected = open?.kind === 'select' ? selecting?.proposals.find((p) => p.id === open.proposalId) : undefined;
  const vacating = open?.kind === 'vacant' ? board.openings.find((o) => o.id === open.openingId) : undefined;
  const removing = open?.kind === 'remove' ? board.openings.find((o) => o.id === open.openingId) : undefined;

  return (
    <>
      <div className="page-head">
        <div className="stack" style={{ gap: 2 }}>
          <span className="sub">Who could serve where</span>
          <h2 style={{ fontSize: 22 }}>Start here</h2>
        </div>
        {readOnly ? null : (
          <div className="row wrap">
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'release' })}>
              <Icon name="release" /> Release someone
            </button>
            <button type="button" className="btn primary" onClick={() => setOpen({ kind: 'propose' })}>
              <Icon name="plus" /> Propose
            </button>
          </div>
        )}
      </div>

      <div className={s.segment} role="group" aria-label="Show">
        <button type="button" aria-pressed={view === 'openings'} onClick={() => setView('openings')}>
          Open callings · {board.openings.length}
        </button>
        <button type="button" aria-pressed={view === 'people'} onClick={() => setView('people')}>
          People · {board.peopleWithoutCalling.length}
        </button>
      </div>

      <div className={s.columns} data-view={view}>
        <section className={s.column} data-section="openings" aria-labelledby="start-openings">
          <div className={s.columnHead}>
            <h2 id="start-openings">
              Open callings <span className="count">{board.openings.length}</span>
            </h2>
            {readOnly ? null : (
              // Admins can make a new calling; editors put an existing one in Open callings.
              <button type="button" className="btn" onClick={() => setOpen({ kind: isAdmin ? 'addCalling' : 'addOpening' })}>
                <Icon name="plus" /> Add a calling
              </button>
            )}
          </div>
          {board.openings.length === 0 ? <div className="empty">Nothing is in Open callings.{readOnly ? '' : ' Add a calling that needs someone, or propose a person for any calling.'}</div> : null}
          <ul className={s.list}>
            {board.openings.map((o) => (
              <OpeningRow
                key={o.id}
                board={board}
                opening={o}
                expanded={expanded.includes(o.id)}
                readOnly={readOnly}
                canRemove={isAdmin}
                onToggle={() => setExpanded((all) => (all.includes(o.id) ? all.filter((id) => id !== o.id) : [...all, o.id]))}
                onPropose={() => setOpen({ kind: 'propose', callingId: o.callingId })}
                onSelect={(p) => setOpen({ kind: 'select', openingId: o.id, proposalId: p.id })}
                onRemove={(p) => act(() => api('DELETE', `proposals/${p.id}`), `${p.name} is no longer a candidate for ${o.title}.`)}
                onVacant={() => setOpen({ kind: 'vacant', openingId: o.id })}
                onRemoveCalling={() => setOpen({ kind: 'remove', openingId: o.id })}
              />
            ))}
          </ul>
        </section>

        <section className={s.column} data-section="people" aria-labelledby="start-people">
          <div className={s.columnHead}>
            <h2 id="start-people">
              People without a calling <span className="count">{board.peopleWithoutCalling.length}</span>
            </h2>
          </div>
          <SearchBox label="Search people without a calling" value={q} onChange={setQ} />
          {people.length === 0 ? <div className="empty">{q.trim() ? `No one without a calling matches “${q}”.` : 'Everyone has a calling or a call in progress.'}</div> : null}
          <ul className={s.list}>
            {people.map((p) => (
              <PersonCard key={p.id} person={p} readOnly={readOnly} onPropose={() => setOpen({ kind: 'propose', personId: p.id })} />
            ))}
          </ul>
        </section>
      </div>

      {open?.kind === 'propose' ? <ProposeDialog personId={open.personId} callingId={open.callingId} onClose={close} /> : null}
      {open?.kind === 'release' ? <ReleaseDialog onClose={close} /> : null}
      {open?.kind === 'addOpening' ? <AddOpeningDialog board={board} onClose={close} /> : null}
      {open?.kind === 'addCalling' ? (
        <AddCallingDialog onClose={close}>
          <div className="stack" style={{ gap: 6 }}>
            <span className="sub">Already in the directory?</span>
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'addOpening' })}>
              Put an existing calling in Open callings
            </button>
          </div>
        </AddCallingDialog>
      ) : null}
      {removing ? <RemoveCallingDialog calling={{ id: removing.callingId, title: removing.title, organization: removing.organization }} onClose={close} /> : null}
      {selecting && selected ? <SelectDialog board={board} opening={selecting} proposal={selected} onClose={close} /> : null}
      {vacating ? (
        <ConfirmDialog
          title={`Leave ${vacating.title} vacant?`}
          confirmLabel="Leave vacant"
          onClose={close}
          onConfirm={() => act(() => api('POST', `openings/${vacating.id}/vacant`), `${vacating.title} was left vacant for now.`)}
        >
          <p>{vacating.title} leaves Open callings and nobody is called to it for now.</p>
          <p className="sub">
            {vacating.proposals.some((p) => p.status === 'proposed') ? 'Its candidates are kept with it. ' : ''}
            To bring it back, go to Directory, then Callings, and look under “Left vacant”.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

interface OpeningRowProps {
  board: Board;
  opening: BoardOpening;
  expanded: boolean;
  readOnly: boolean;
  canRemove: boolean;
  onToggle: () => void;
  onPropose: () => void;
  onSelect: (p: OpeningProposal) => void;
  onRemove: (p: OpeningProposal) => void;
  onVacant: () => void;
  onRemoveCalling: () => void;
}

/** What a candidate holds now, and what would happen to each if they are selected. */
function candidateLine(board: Board, p: OpeningProposal): string {
  const callings = board.people.find((x) => x.id === p.personId)?.callings ?? [];
  if (!callings.length) return 'No calling';
  return callings.map((c) => `${c.title} now · ${c.releasing ? 'release on the board' : p.releaseAssignmentIds.includes(c.assignmentId) ? 'would be released' : 'would keep it'}`).join('; ');
}

/** For a shared calling: others serving in it whose release was ticked when this candidate was proposed. */
const alsoReleasing = (o: BoardOpening, p: OpeningProposal) => (o.multiple ? o.holders.filter((h) => h.personId !== p.personId && p.releaseAssignmentIds.includes(h.assignmentId)) : []);

function OpeningRow({ board, opening: o, expanded, readOnly, canRemove, onToggle, onPropose, onSelect, onRemove, onVacant, onRemoveCalling }: OpeningRowProps) {
  const mark = openingSeat(o);
  const proposed = o.proposals.filter((p) => p.status === 'proposed');
  const declined = o.proposals.filter((p) => p.status === 'declined');
  const bodyId = `opening-${o.id}`;
  const summary = proposed.length
    ? `Proposed: ${proposed.map((p) => p.name).join(', ')}`
    : declined.length
      ? `No one proposed now · ${declined.length} declined`
      : readOnly
        ? 'No one proposed.'
        : 'No one proposed. Open to propose or leave vacant.';
  return (
    <li className={`${s.opening} ${expanded ? s.openingOn : ''}`}>
      <button type="button" className={s.openingHead} aria-expanded={expanded} aria-controls={expanded ? bodyId : undefined} onClick={onToggle}>
        <span className={s.openingTitle}>
          <span className={s.name}>{o.title}</span>
          <span className="sub">{o.organization}</span>
        </span>
        <span className={s.openingMark}>
          <SeatMark seat={mark.seat}>{mark.text}</SeatMark>
        </span>
        <span className={s.chevron} data-open={expanded}>
          <Icon name="chevron" />
        </span>
        {o.note ? <span className={s.openingNote}>{o.note}</span> : null}
        {expanded ? null : <span className={s.openingSummary}>{summary}</span>}
      </button>
      {expanded ? (
        <div id={bodyId} className={s.openingBody}>
          {o.holders.length ? (
            <p className="sub">
              Serving now: {o.holders.map((h) => (h.releasing ? `${h.name} (release on the board)` : h.name)).join(', ')}
              {o.seat === 'filled' && !o.opensWith ? '. Selecting someone else puts a release on the board.' : ''}
            </p>
          ) : null}
          {o.proposals.length === 0 ? <p className="sub">No one proposed yet.</p> : null}
          <ul className={s.candidates} aria-label={`Candidates for ${o.title}`}>
            {proposed.map((p) => (
              <li key={p.id} className={s.candidate}>
                <span className={s.candidateText}>
                  <span className={s.name}>{p.name}</span>
                  <span className="sub">{candidateLine(board, p)}</span>
                  {alsoReleasing(o, p).length ? <span className="sub">Also releasing {alsoReleasing(o, p).map((h) => h.name).join(', ')}, on their own card</span> : null}
                </span>
                {readOnly ? null : (
                  <span className="row">
                    <button type="button" className="btn icon bare" aria-label={`Remove ${p.name} as a candidate for ${o.title}`} title="Remove candidate" onClick={() => onRemove(p)}>
                      <Icon name="close" />
                    </button>
                    <button type="button" className="btn soft" onClick={() => onSelect(p)}>
                      Select<span className="visually-hidden"> {p.name}</span>
                    </button>
                  </span>
                )}
              </li>
            ))}
            {declined.map((p) => (
              <li key={p.id} className={s.candidate}>
                <span className={s.candidateText}>
                  <span className={`${s.name} ${s.struck}`}>{p.name}</span>
                  <span className="sub">Declined · {p.declineReason || 'no reason recorded'} · cannot be proposed again</span>
                </span>
              </li>
            ))}
          </ul>
          {readOnly ? null : (
            <div className="row wrap">
              <button type="button" className="btn" onClick={onPropose}>
                <Icon name="plus" /> Propose someone
              </button>
              <button type="button" className="btn" onClick={onVacant}>
                Leave vacant…
              </button>
              {canRemove ? (
                <button type="button" className="btn danger" onClick={onRemoveCalling}>
                  Remove calling…<span className="visually-hidden"> {o.title}</span>
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

function PersonCard({ person, readOnly, onPropose }: { person: PersonWithout; readOnly: boolean; onPropose: () => void }) {
  const proposals = person.proposals as PersonProposal[];
  return (
    <li className={s.person}>
      <div className={s.personHead}>
        <Avatar name={person.name} />
        <div className={s.personText}>
          <h3 className={s.name}>{person.name}</h3>
          <span className="sub">{person.notes || 'No calling'}</span>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn soft" onClick={onPropose}>
            Propose a calling
            <span className="visually-hidden"> for {person.name}</span>
          </button>
        )}
      </div>
      {proposals.length ? (
        <div className={s.proposedFor}>
          <span className="sub">Proposed for</span>
          <ul className={s.marks} aria-label={`${person.name} is proposed for`}>
            {proposals.map((p) => (
              <li key={p.proposalId}>
                <SeatMark seat={p.seat}>{p.title}</SeatMark>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

/** Says in plain words what selecting this candidate puts on the board, then does it. */
function SelectDialog({ board, opening: o, proposal: p, onClose }: { board: Board; opening: BoardOpening; proposal: OpeningProposal; onClose: () => void }) {
  const { act } = useBoard();
  const stage = board.stages[0]?.name ?? 'the first stage';
  const own = (board.people.find((x) => x.id === p.personId)?.callings ?? []).filter((c) => p.releaseAssignmentIds.includes(c.assignmentId));
  const holders = o.multiple ? [] : o.holders.filter((h) => h.personId !== p.personId);
  const suggested = alsoReleasing(o, p);
  const already = [...own.filter((c) => c.releasing).map((c) => `${p.name}'s release as ${c.title}`), ...[...holders, ...suggested].filter((h) => h.releasing).map((h) => `${h.name}'s release as ${o.title}`)];
  return (
    <ConfirmDialog title={`Select ${p.name}?`} confirmLabel={`Select ${firstName(p.name)}`} onClose={onClose} onConfirm={() => act(() => api('POST', `proposals/${p.id}/select`), `${p.name} was selected for ${o.title}. It is on the board in ${stage}.`)}>
      <p>
        This goes on the board, in <strong>{stage}</strong>:
      </p>
      <ul className={s.planned}>
        <li>
          <Chip kind="call" word>
            {p.name} · {o.title}
          </Chip>
        </li>
        {own
          .filter((c) => !c.releasing)
          .map((c) => (
            <li key={c.assignmentId}>
              <Chip kind="release" word>
                {p.name} · {c.title}
              </Chip>
              <span className="sub">Chosen when {firstName(p.name)} was proposed.</span>
            </li>
          ))}
        {holders
          .filter((h) => !h.releasing)
          .map((h) => (
            <li key={h.assignmentId}>
              <Chip kind="release" word>
                {h.name} · {o.title}
              </Chip>
              <span className="sub">
                {firstName(h.name)} is serving as {o.title} now, and only one person serves in it.
              </span>
            </li>
          ))}
        {suggested
          .filter((h) => !h.releasing)
          .map((h) => (
            <li key={h.assignmentId}>
              <Chip kind="release" word>
                {h.name} · {o.title}
              </Chip>
              <span className="sub">Its own card, moved on its own. Not tied to this call.</span>
            </li>
          ))}
      </ul>
      {already.length ? <p className="sub">Already on the board: {already.join('; ')}.</p> : null}
      <p className="sub">
        {o.title} leaves Open callings while this call is in progress.{o.multiple && o.holders.length ? ' Everyone serving in it now keeps serving.' : ''}
      </p>
    </ConfirmDialog>
  );
}

/** Adds any calling to Open callings, with an optional note about what is needed. */
function AddOpeningDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const { act } = useBoard();
  const [calling, setCalling] = useState<BoardCalling | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useReturnFocus();
  const noteRef = useFocusOnOpen<HTMLTextAreaElement>(calling ? 'always' : 'never');
  const inOpen = new Set(board.openings.map((o) => o.callingId));

  if (!calling) {
    return (
      <Dialog key="pick" title="Add to Open callings" onClose={onClose} width={560}>
        <p>Which calling needs someone?</p>
        <CallingPicker callings={board.callings} autoFocus blocked={(c) => (inOpen.has(c.id) ? 'Already in Open callings' : callingBusy(board, c))} onPick={setCalling} />
      </Dialog>
    );
  }
  const submit = async () => {
    setBusy(true);
    const ok = await act(() => api('POST', 'openings', { callingId: calling.id, note: note.trim() }), `${calling.title} was added to Open callings.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      key="note"
      title="Add to Open callings"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setCalling(null)}>
            Back
          </button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy}>
            Add to Open callings
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 4 }}>
        <span className={s.name}>{calling.title}</span>
        <span className="sub">{calling.organization}</span>
      </div>
      {calling.holders.length ? (
        <p className="sub">
          Serving now: {calling.holders.map((h) => h.name).join(', ')}.{calling.seat === 'filled' ? ' Nothing changes for them until someone else is selected.' : ' They keep serving.'}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor="opening-note">Note (optional)</label>
        <textarea id="opening-note" ref={noteRef} className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="For example: one more teacher for the oldest class" />
      </div>
    </Dialog>
  );
}
