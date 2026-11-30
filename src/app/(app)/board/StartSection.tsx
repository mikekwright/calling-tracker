'use client';
// The board's start section: two tabs, Proposals and Members in need, each with a count.
// Proposals has one card per calling that needs someone. On a card: whether a release is required
// (distinct callings only), the proposed names with × to remove each, a picker to add a name (with a
// warning when that person started a calling less than a year ago), Dismiss, and Start, which moves
// the one chosen person to Pray to confirm. Add calling picks a calling from the Callings list;
// callings themselves are only made in Directory → Callings.
// Members in need lists the people without a calling who are neither hidden nor proposed, each with
// a picker to propose them for a calling and Hide (with a required note).
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, useBoard, type Board, type BoardOpening } from '../../ui/api';
import { Badge, Dialog, Icon } from '../../ui/components';
import { Picker, type PickerOption } from './Picker';
import { addCallingOptions, memberCallingOptions, nameOptions, orderOpenings, recentCallings, recentWarning, releaseLine, startBlock, type OpeningProposal } from './start';
import './start.css';

/** What the start section shows: the board's lists after the filters. */
export type StartLists = Pick<Board, 'openings' | 'peopleWithoutCalling'>;
type TabId = 'proposals' | 'members';
const TAB_KEY = 'calling-tracker.board.start-tab';
const NOTHING_MATCHES = 'Nothing matches';

/** The tab chosen last on this device. */
function useStartTab(): [TabId, (t: TabId) => void] {
  const [tab, setTab] = useState<TabId>('proposals');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TAB_KEY);
      if (saved === 'proposals' || saved === 'members') setTab(saved);
    } catch {
      /* private browsing: not remembered */
    }
  }, []);
  return [
    tab,
    (t: TabId) => {
      setTab(t);
      try {
        window.localStorage.setItem(TAB_KEY, t);
      } catch {
        /* see above */
      }
    },
  ];
}

export function StartSection({ board, shownLists, limit, loading, readOnly, phone }: { board: Board | null; shownLists: StartLists | null; limit: number; loading: boolean; readOnly: boolean; phone: boolean }) {
  const [tab, setTab] = useStartTab();
  const [adding, setAdding] = useState(false);
  // The calling just added: the list shows everything and brings its card into view.
  const [added, setAdded] = useState<string | null>(null);
  const id = useId();
  const lists = shownLists ?? board;
  const counts: Record<TabId, number> = { proposals: lists?.openings.length ?? 0, members: lists?.peopleWithoutCalling.length ?? 0 };
  const tabs: { id: TabId; name: string }[] = [
    { id: 'proposals', name: 'Proposals' },
    { id: 'members', name: 'Members in need' },
  ];
  const waiting = loading || !board;

  return (
    <section className="bd-sec bd-sec-start" aria-label="Start here">
      {phone ? null : (
        <div className="bd-sec-head">
          <h2>Start here</h2>
          <span className="sub">Callings to fill and members to consider</span>
        </div>
      )}
      <div className="bd-sec-body">
        <div className="st-tabs" role="tablist" aria-label="Start here">
          {tabs.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${id}-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`${id}-panel`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => {
                const next = e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? tabs[(i + 1) % 2] : undefined;
                if (!next) return;
                e.preventDefault();
                setTab(next.id);
                document.getElementById(`${id}-tab-${next.id}`)?.focus();
              }}
            >
              <span>{t.name}</span>
              <span className="st-count" aria-label={`${counts[t.id]} ${t.id === 'proposals' ? 'proposal cards' : 'members'}`}>
                {waiting ? '…' : counts[t.id]}
              </span>
            </button>
          ))}
        </div>
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="st-panel">
          {tab === 'proposals' ? (
            <>
              {readOnly ? null : (
                <div className="st-actions">
                  <button type="button" className="btn bd-add" onClick={() => setAdding(true)}>
                    <Icon name="plus" />
                    Add calling
                  </button>
                </div>
              )}
              <ProposalList board={board} lists={lists} limit={limit} loading={waiting} readOnly={readOnly} added={added} onShown={() => setAdded(null)} />
            </>
          ) : (
            <MembersList board={board} lists={lists} limit={limit} loading={waiting} readOnly={readOnly} />
          )}
        </div>
      </div>
      {adding && board ? <AddCallingDialog board={board} onClose={() => setAdding(false)} onAdded={setAdded} /> : null}
    </section>
  );
}

// ---------- lists ----------

function MoreButton({ more, all, total, limit, onToggle }: { more: number; all: boolean; total: number; limit: number; onToggle: () => void }) {
  if (!(more > 0 || (all && total > limit))) return null;
  return (
    <button type="button" className="btn soft block bd-more" aria-expanded={all} onClick={onToggle}>
      {all ? 'Show fewer' : `Show ${more} more`}
      <Icon name="chevron" />
    </button>
  );
}

function ProposalList({ board, lists, limit, loading, readOnly, added, onShown }: { board: Board | null; lists: StartLists | null; limit: number; loading: boolean; readOnly: boolean; added: string | null; onShown: () => void }) {
  const [all, setAll] = useState(false);
  // A calling back after a declined call goes first and is always in view.
  const openings = useMemo(() => orderOpenings(lists?.openings ?? []), [lists]);
  const listRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!added) return;
    setAll(true);
    const el = listRef.current?.querySelector<HTMLElement>(`[data-calling="${CSS.escape(added)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    el.focus({ preventScroll: true });
    onShown();
  }, [added, openings, all, onShown]);
  if (loading || !board) return <p className="bd-none">Loading…</p>;
  if (!openings.length) return <p className="bd-none">{board.openings.length ? NOTHING_MATCHES : 'No callings in Proposals'}</p>;
  const shown = all ? Infinity : Math.max(limit, openings.filter((o) => o.proposals.some((p) => p.status === 'declined')).length);
  return (
    <section aria-label="Proposals" className="bd-start-list" ref={listRef}>
      {openings.slice(0, shown).map((o) => (
        <ProposalCard key={o.id} board={board} opening={o} readOnly={readOnly} />
      ))}
      <MoreButton more={Math.max(0, openings.length - shown)} all={all} total={openings.length} limit={limit} onToggle={() => setAll(!all)} />
    </section>
  );
}

/**
 * Members in need: the people without a calling who are neither hidden nor proposed. Each has a
 * picker of the callings they can be proposed for (those in Proposals and the dismissed ones) and
 * Hide, which asks why. Once proposed, a person leaves this list and shows on that proposal card.
 */
function MembersList({ board, lists, limit, loading, readOnly }: { board: Board | null; lists: StartLists | null; limit: number; loading: boolean; readOnly: boolean }) {
  const [all, setAll] = useState(false);
  if (loading || !board) return <p className="bd-none">Loading…</p>;
  const people = lists?.peopleWithoutCalling ?? [];
  if (!people.length) return <p className="bd-none">{board.peopleWithoutCalling.length ? NOTHING_MATCHES : 'Everyone has a calling, a call in progress or a proposal'}</p>;
  const shown = all ? Infinity : limit;
  return (
    <section aria-label="Members in need" className="bd-start-list">
      {people.slice(0, shown).map((p) => (
        <MemberCard key={p.id} board={board} person={p} readOnly={readOnly} />
      ))}
      <MoreButton more={Math.max(0, people.length - shown)} all={all} total={people.length} limit={limit} onToggle={() => setAll(!all)} />
    </section>
  );
}

type NeedPerson = Board['peopleWithoutCalling'][number];

function MemberCard({ board, person: p, readOnly }: { board: Board; person: NeedPerson; readOnly: boolean }) {
  const { act } = useBoard();
  const [busy, setBusy] = useState(false);
  const [hiding, setHiding] = useState(false);
  const options = useMemo(() => memberCallingOptions(board, p.id), [board, p.id]);
  const headId = useId();

  const propose = async (option: PickerOption) => {
    const chosen = options.find((o) => o.id === option.id);
    if (!chosen || busy) return;
    const callings = board.people.find((x) => x.id === p.id)?.callings ?? [];
    const warning = recentWarning(p.name, callings, board.today);
    setBusy(true);
    await act(async () => {
      // A dismissed calling comes back into Proposals first, so the proposal lands on its card.
      if (chosen.dismissedOpeningId) await api('POST', `openings/${chosen.dismissedOpeningId}/restore`);
      return api('POST', 'proposals', { personId: p.id, callingId: chosen.callingId });
    }, `${p.name} was proposed for ${chosen.label}${chosen.dismissedOpeningId ? `, which is back in Proposals` : ''}.${warning ? ` Note: ${warning}` : ''}`);
    setBusy(false);
  };

  return (
    <article className="card bd-start st-member" aria-labelledby={headId}>
      <div className="st-member-head">
        <div className="st-card-head">
          <strong id={headId}>{p.name}</strong>
          {p.notes ? <span className="sub">{p.notes}</span> : null}
        </div>
        {readOnly ? null : (
          <button type="button" className="btn st-hide" disabled={busy} onClick={() => setHiding(true)}>
            Hide<span className="visually-hidden"> {p.name}</span>
          </button>
        )}
      </div>
      {readOnly ? null : <Picker label={`Propose ${p.name} for a calling`} labelHidden placeholder="Propose for a calling" options={options} onPick={propose} disabled={busy} empty="No callings in Proposals or dismissed" />}
      {hiding ? <HideMemberDialog person={p} onClose={() => setHiding(false)} /> : null}
    </article>
  );
}

/** Hide a person from Members in need. A note saying why is required; Directory → People shows them again. */
function HideMemberDialog({ person, onClose }: { person: NeedPerson; onClose: () => void }) {
  const { act } = useBoard();
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => fieldRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!why.trim() || busy) return;
    setBusy(true);
    const ok = await act(() => api('POST', `people/${encodeURIComponent(person.id)}/hide`, { note: why.trim() }), `${person.name} is hidden from Members in need. Show them again in Directory → People.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={`Hide ${person.name}?`}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={`${fieldId}-form`} className="btn primary" disabled={busy || !why.trim()}>
            Hide
          </button>
        </>
      }
    >
      <form id={`${fieldId}-form`} className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <p className="sub">{person.name} stops being listed in Members in need until someone shows them again in Directory → People. They can still be proposed from a proposal card.</p>
        <div className="field">
          <label htmlFor={fieldId}>Why?</label>
          <textarea id={fieldId} ref={fieldRef} className="input" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} required aria-describedby={`${fieldId}-help`} />
          <span id={`${fieldId}-help`} className="sub">
            Required. Kept in {person.name}’s history.
          </span>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- a proposal card ----------

function ProposalCard({ board, opening: o, readOnly }: { board: Board; opening: BoardOpening; readOnly: boolean }) {
  const { act } = useBoard();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const proposed = o.proposals.filter((p) => p.status === 'proposed');
  const declined = o.proposals.filter((p) => p.status === 'declined');
  const release = releaseLine(o);
  const blocked = startBlock(o);
  const options = useMemo(() => nameOptions(board, o), [board, o]);
  const headId = useId();
  const blockId = useId();

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    const ok = await act(fn, done);
    setBusy(false);
    return ok;
  };
  const add = (option: PickerOption) => {
    const person = board.people.find((p) => p.id === option.id);
    const warning = person ? recentWarning(person.name, person.callings, board.today) : null;
    void run(() => api('POST', 'proposals', { personId: option.id, callingId: o.callingId }), `${option.label} was proposed for ${o.title}.${warning ? ` Note: ${warning}` : ''}`);
  };
  const remove = (p: OpeningProposal) => void run(() => api('DELETE', `proposals/${p.id}`), `${p.name} was removed from ${o.title}.`);
  const dismiss = () => void run(() => api('POST', `openings/${o.id}/vacant`), `${o.title} was dismissed. Bring it back with Add calling, or from Directory → Callings.`);
  const start = () => (proposed.length === 1 ? void run(() => api('POST', `proposals/${proposed[0].id}/select`), startedText(o, proposed[0], board)) : setChoosing(true));

  return (
    <article className="card dashed bd-start st-card" aria-labelledby={headId} data-calling={o.callingId} tabIndex={-1}>
      <div className="st-card-head">
        <strong id={headId}>{o.title}</strong>
        <span className="sub">{o.organization}</span>
      </div>
      <span className={`st-release ${release.required ? 'required' : ''}`}>
        {release.required ? <Icon name="release" /> : null}
        {release.text}
      </span>
      {declined.length ? (
        <span>
          <Badge icon="back">Back after a decline</Badge>
        </span>
      ) : null}
      {o.note ? <span className="sub">{o.note}</span> : null}

      <ul className="st-names" aria-label={`Proposed for ${o.title}`}>
        {proposed.map((p) => {
          const recent = recentCallings(p.callingsNow, board.today);
          return (
            <li key={p.id} className="st-name">
              <span className="st-name-text">
                <span className="st-name-line">
                  {recent.length ? <Icon name="alert" label="Recent calling" /> : null}
                  <span>{p.name}</span>
                </span>
                {recent.length ? <span className="st-warn-text">Recent: {recent.map((c) => c.text).join('; ')}</span> : null}
              </span>
              {readOnly ? null : (
                <button type="button" className="btn icon bare st-x" aria-label={`Remove ${p.name} from ${o.title}`} title="Remove" disabled={busy} onClick={() => remove(p)}>
                  <Icon name="close" />
                </button>
              )}
            </li>
          );
        })}
        {declined.map((p) => (
          <li key={p.id} className="st-name declined">
            <span className="st-name-text">
              <span>
                <s>{p.name}</s> · declined
              </span>
              {p.declineReason ? <span className="sub">{p.declineReason}</span> : null}
            </span>
          </li>
        ))}
        {!o.proposals.length ? <li className="sub st-nobody">No one proposed yet</li> : null}
      </ul>

      {readOnly ? null : (
        <>
          <Picker label={`Add a name to ${o.title}`} labelHidden placeholder="Add a name" options={options} onPick={add} disabled={busy} empty="Nobody else can be proposed" />
          <div className="st-card-foot">
            <button type="button" className="btn" disabled={busy} onClick={dismiss}>
              Dismiss<span className="visually-hidden"> {o.title}</span>
            </button>
            <button type="button" className="btn primary" disabled={busy || !!blocked} aria-describedby={blocked ? blockId : undefined} onClick={start}>
              Start<span className="visually-hidden"> {o.title}</span>
            </button>
          </div>
          {blocked ? (
            <span id={blockId} className="sub st-block">
              {blocked}
            </span>
          ) : null}
        </>
      )}
      {choosing ? <StartDialog board={board} opening={o} onClose={() => setChoosing(false)} /> : null}
    </article>
  );
}

/** "Ana Lopez is in Pray to confirm for Primary Teacher. Karen Shaw's release started too." */
function startedText(o: BoardOpening, p: OpeningProposal, board: Board) {
  const stage = board.stages[0]?.name ?? 'Pray to confirm';
  const holder = o.distinct ? o.holders.find((h) => h.personId !== p.personId && !h.releasing) : undefined;
  return `${p.name} is in ${stage} for ${o.title}.${holder ? ` ${holder.name}'s release started too.` : ''}`;
}

/** With more than one name: choose exactly one, then move them to Pray to confirm. */
function StartDialog({ board, opening: o, onClose }: { board: Board; opening: BoardOpening; onClose: () => void }) {
  const { act } = useBoard();
  const proposed = o.proposals.filter((p) => p.status === 'proposed');
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = useId();
  const stage = board.stages[0]?.name ?? 'Pray to confirm';
  const pick = proposed.find((p) => p.id === chosen);
  const submit = async () => {
    if (!pick || busy) return;
    setBusy(true);
    const ok = await act(() => api('POST', `proposals/${pick.id}/select`), startedText(o, pick, board));
    setBusy(false);
    if (ok) onClose();
  };
  const release = releaseLine(o);
  return (
    <Dialog
      title={`Start ${o.title}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!pick || busy} onClick={submit}>
            Move to {stage}
          </button>
        </>
      }
    >
      <fieldset className="st-choose">
        <legend>Who goes to {stage}?</legend>
        {proposed.map((p) => {
          const recent = recentCallings(p.callingsNow, board.today);
          return (
            <label key={p.id} className="check st-choice">
              <input type="radio" name={name} value={p.id} checked={chosen === p.id} onChange={() => setChosen(p.id)} />
              <span className="st-name-text">
                <span>{p.name}</span>
                <span className={recent.length ? 'st-warn-text' : 'sub'}>{recent.length ? `Recent: ${recent.map((c) => c.text).join('; ')}` : p.callingsNow.length ? p.callingsNow.map((c) => c.title).join(', ') : 'No calling'}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {release.required ? <p className="sub">{release.text}. Their release goes on the board too.</p> : null}
      <p className="sub">{o.title} leaves Proposals while the call is in progress. The other names are kept: if the call is declined or cancelled, it comes back with them.</p>
    </Dialog>
  );
}

// ---------- add calling ----------

/** Picks a calling from the Callings list into Proposals. A dismissed calling comes back. Never makes a calling. */
function AddCallingDialog({ board, onClose, onAdded }: { board: Board; onClose: () => void; onAdded: (callingId: string) => void }) {
  const { act } = useBoard();
  const options = useMemo(() => addCallingOptions(board), [board]);
  const [busy, setBusy] = useState(false);
  const pick = async (o: PickerOption) => {
    const chosen = options.find((x) => x.id === o.id);
    if (!chosen || busy) return;
    setBusy(true);
    const ok = await act(
      () => (chosen.dismissedOpeningId ? api('POST', `openings/${chosen.dismissedOpeningId}/restore`) : api('POST', 'openings', { callingId: chosen.id })),
      `${chosen.label} is in Proposals.`,
    );
    setBusy(false);
    if (ok) {
      onClose();
      onAdded(chosen.id);
    }
  };
  return (
    <Dialog title="Add calling" onClose={onClose} width={520}>
      <p>Which calling needs someone? Callings are made in Directory → Callings.</p>
      <AutoFocusPicker options={options} onPick={pick} busy={busy} />
    </Dialog>
  );
}

function AutoFocusPicker({ options, onPick, busy }: { options: PickerOption[]; onPick: (o: PickerOption) => void; busy: boolean }) {
  const [ref] = useState(() => ({ current: null as HTMLInputElement | null }));
  // The dialog takes focus first; then the field gets it (not on touch screens, where it would raise the keyboard).
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const frame = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [ref]);
  return <Picker label="Calling to add" placeholder="Type or choose a calling" options={options} onPick={onPick} disabled={busy} empty="Every calling is already in Proposals" inputRef={ref} />;
}
