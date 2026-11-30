'use client';
// The board. A start section on the left, the in-progress columns in the middle with a call lane
// above a release lane, and a complete section on the right. Every card is one change.
// On a desktop the middle scrolls sideways between the two fixed sections; on a tablet the whole
// board scrolls sideways; on a phone each section and stage is a tab.
// Cards move by dragging (within their own lane), by the next-step button, or from the card panel.
// Above the board, a filter bar (FilterBar.tsx) narrows it by person or calling and can hide cards on hold;
// the filters are kept in the address and the rules for them are in filters.ts.
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
  type Modifier,
  type PointerSensorOptions,
} from '@dnd-kit/core';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { Stage } from '@/domain/types';
import { AddCallingDialog } from '../../ui/AddCallingDialog';
import { useBoard, type Board, type BoardChange, type BoardOpening } from '../../ui/api';
import { Badge, Icon, SeatMark, plural } from '../../ui/components';
import { BoardActions, useActions } from './actions';
import { BoardCard, CardGhost } from './BoardCard';
import { CardPanel } from './CardPanel';
import { FilterBar } from './FilterBar';
import { callingOptions, filterBoard, filterSummary, filtersQuery, isFiltered, optionLabel, parseFilters, personOptions, type BoardFilters } from './filters';
import { IN_PROGRESS, LANES, ageLabel, cardTitle, cardsIn, laneHas, nextLaneView, orgColour, orgColours, stageName, LANE_VIEWS, type Lane, type LaneView } from './model';
import './board.css';

const TABS = [{ id: 'start', name: 'Start here' }, ...IN_PROGRESS.map((c) => ({ id: c.stage, name: c.name })), { id: 'complete', name: 'Complete' }];
const ORDER: Stage[] = ['pray', 'schedule', 'ready', 'record', 'set_apart', 'complete'];

function useMedia(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** A choice remembered on this device. */
function useStored<T extends string>(key: string, initial: T, allowed: readonly string[]): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved && allowed.includes(saved)) setValue(saved as T);
    } catch {
      /* private browsing: the choice just is not remembered */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        /* see above */
      }
    },
    [key],
  );
  return [value, set];
}

// ---------- dragging ----------

/** The mouse (or a pen) starts a drag after a few pixels. Fingers go through the touch sensor's press delay instead. */
class MouseSensor extends PointerSensor {
  static activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent: event }: ReactPointerEvent, { onActivation }: PointerSensorOptions) => {
        if (!event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return false;
        onActivation?.({ event });
        return true;
      },
    },
  ];
}

interface DropData {
  lane: Lane;
  stage: Stage;
  label: string;
}
const dragged = (data: unknown) => (data as { change?: BoardChange } | undefined)?.change;

/** With the keyboard, arrow keys step from one stage of the card's lane to the next instead of nudging by pixels. */
let keyboardTarget: string | null = null;
const coordinateGetter: KeyboardCoordinateGetter = (event, { context }) => {
  const step = event.code === 'ArrowRight' || event.code === 'ArrowDown' ? 1 : event.code === 'ArrowLeft' || event.code === 'ArrowUp' ? -1 : 0;
  if (!step) return undefined;
  event.preventDefault();
  const { droppableRects, active, collisionRect } = context;
  const change = dragged(active?.data.current);
  if (!change) return undefined;
  const idOf = (stage: Stage) => [`drop:${change.kind}:${stage}`, `dock:${stage}`].find((id) => droppableRects.has(id)) ?? null;
  const here = (keyboardTarget?.split(':').pop() as Stage | undefined) ?? change.stage;
  for (let i = ORDER.indexOf(here) + step; i >= 0 && i < ORDER.length; i += step) {
    const id = idOf(ORDER[i]);
    const rect = id ? droppableRects.get(id) : null;
    if (!id || !rect) continue;
    keyboardTarget = id;
    return { x: rect.left + Math.max(0, (rect.width - (collisionRect?.width ?? 0)) / 2), y: rect.top + 8 };
  }
  return undefined;
};
const collisionDetection: CollisionDetection = (args) => {
  if (args.pointerCoordinates) return pointerWithin(args);
  const target = keyboardTarget ? args.droppableContainers.find((d) => d.id === keyboardTarget) : undefined;
  return target ? [{ id: target.id, data: { droppableContainer: target, value: 1 } }] : rectIntersection(args);
};

/** On a phone the dragged card rides above the finger, so it never hides the stage it is about to be dropped on. */
const aboveFinger: Modifier = ({ activatorEvent, draggingNodeRect, overlayNodeRect, transform }) => {
  if (!activatorEvent || !draggingNodeRect || !overlayNodeRect) return transform;
  const point = 'touches' in activatorEvent ? (activatorEvent as TouchEvent).touches[0] : 'clientX' in activatorEvent ? (activatorEvent as MouseEvent) : null;
  if (!point) return transform;
  return { ...transform, x: transform.x + point.clientX - draggingNodeRect.left - overlayNodeRect.width / 2, y: transform.y + point.clientY - draggingNodeRect.top - overlayNodeRect.height - 28 };
};

const titleOf = (data: unknown) => {
  const c = dragged(data);
  return c ? `${c.personName}, ${cardTitle(c)}` : 'The card';
};
const labelOf = (data: unknown) => (data as DropData | undefined)?.label ?? 'a stage';
const announcements: Announcements = {
  onDragStart: ({ active }) => `Picked up ${titleOf(active.data.current)}.`,
  onDragOver: ({ active, over }) => (over ? `${titleOf(active.data.current)} is over ${labelOf(over.data.current)}.` : `${titleOf(active.data.current)} is not over a stage.`),
  onDragEnd: ({ active, over }) => (over ? `Dropped ${titleOf(active.data.current)} on ${labelOf(over.data.current)}.` : `${titleOf(active.data.current)} was put back.`),
  onDragCancel: ({ active }) => `Stopped moving ${titleOf(active.data.current)}.`,
};
const screenReaderInstructions = { draggable: 'Press Space to pick up this card. Use the arrow keys to choose a stage in its lane, Space to drop it there, or Escape to leave it where it was.' };

function DropZone({ id, data, disabled, className = '', label, children }: { id: string; data: DropData; disabled?: boolean; className?: string; label?: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data, disabled });
  return (
    <div ref={setNodeRef} className={`${className} ${isOver ? 'over' : ''}`} role="group" aria-label={label}>
      {children}
    </div>
  );
}

// ---------- cards in a cell ----------

/** Says whether the filters emptied a cell that has cards without them. */
type Emptied = (lane: Lane, stage: Stage) => boolean;
const NOTHING_MATCHES = 'Nothing matches';

function Cards({ changes, colours, phone, loading, emptied = false }: { changes: BoardChange[]; colours: Map<string, string>; phone: boolean; loading: boolean; emptied?: boolean }) {
  if (loading) return <p className="bd-none">Loading…</p>;
  if (!changes.length) return emptied ? <p className="bd-nomatch">{NOTHING_MATCHES}</p> : null;
  return (
    <>
      {changes.map((c) => (
        <BoardCard key={c.id} change={c} colour={orgColour(colours, c.organization)} phone={phone} />
      ))}
    </>
  );
}

// ---------- the start section ----------

function openingSeat(o: BoardOpening, today: string) {
  if (o.opensWith) return <SeatMark seat="open">Opens with {o.opensWith}</SeatMark>;
  if (o.seat === 'shared') return <SeatMark seat="shared">Shared · {o.holders.length} serving</SeatMark>;
  if (o.seat === 'filled') return <SeatMark seat="filled">Filled · {o.holders.map((h) => h.name).join(', ')}</SeatMark>;
  return <SeatMark seat="open">Open · {ageLabel(o.createdAt, today)}</SeatMark>;
}

/** Open again because the person called to it declined. */
const returned = (o: BoardOpening) => o.proposals.some((p) => p.status === 'declined');

/** What the start section shows: the board's lists after the filters. */
type StartLists = Pick<Board, 'openings' | 'peopleWithoutCalling'>;

function StartList({ id, board, shownLists, limit, loading }: { id: 'open' | 'people'; board: Board | null; shownLists: StartLists | null; limit: number; loading: boolean }) {
  const name = id === 'open' ? 'Open callings' : 'People without a calling';
  const lists = shownLists ?? board;
  const total = id === 'open' ? (lists?.openings.length ?? 0) : (lists?.peopleWithoutCalling.length ?? 0);
  const unfiltered = id === 'open' ? (board?.openings.length ?? 0) : (board?.peopleWithoutCalling.length ?? 0);
  const [all, setAll] = useState(false);
  // A calling that came back after a declined call goes first, and is always in view:
  // otherwise it can sit under "N more" and look as if the decline did not put it back.
  const openings = useMemo(() => {
    const list = lists?.openings ?? [];
    return [...list.filter(returned), ...list.filter((o) => !returned(o))];
  }, [lists]);
  const shown = all ? Infinity : id === 'open' ? Math.max(limit, openings.filter(returned).length) : limit;
  const more = Math.max(0, total - shown);
  return (
    <section aria-label={name} className="bd-start-list">
      <h3 className="bd-start-head">{name}</h3>
      {loading || !board ? (
        <p className="bd-none">Loading…</p>
      ) : total === 0 ? (
        <p className="bd-none">{unfiltered ? NOTHING_MATCHES : 'Nothing here'}</p>
      ) : id === 'open' ? (
        openings.slice(0, shown).map((o) => {
          const proposed = o.proposals.filter((p) => p.status === 'proposed');
          const declined = o.proposals.filter((p) => p.status === 'declined');
          return (
            <Link key={o.id} href="/start" className="card dashed bd-start">
              <strong>{o.title}</strong>
              <span>{openingSeat(o, board.today)}</span>
              {declined.length ? (
                <span>
                  <Badge icon="back">Back after a decline</Badge>
                </span>
              ) : null}
              {proposed.length ? (
                <span className="bd-names">
                  {proposed.map((p) => (
                    <span key={p.id} className="bd-pill">
                      {p.name}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="sub">No one proposed</span>
              )}
              {declined.map((p) => (
                <span key={p.id} className="sub">
                  {p.name} declined
                </span>
              ))}
            </Link>
          );
        })
      ) : (
        (lists?.peopleWithoutCalling ?? []).slice(0, shown).map((p) => (
          <Link key={p.id} href="/start" className="card bd-start">
            <strong>{p.name}</strong>
            {p.notes ? <span className="sub">{p.notes}</span> : null}
            {p.proposals.length ? (
              <span className="bd-names">
                {p.proposals.map((pr: { proposalId: string; title: string; seat: 'open' | 'filled' | 'shared' }) => (
                  <SeatMark key={pr.proposalId} seat={pr.seat}>
                    {pr.title}
                  </SeatMark>
                ))}
              </span>
            ) : (
              <span className="sub">Nothing proposed</span>
            )}
          </Link>
        ))
      )}
      {more > 0 || (all && total > limit) ? (
        <button type="button" className="btn soft block bd-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show ${more} more`}
          <Icon name="chevron" />
        </button>
      ) : null}
    </section>
  );
}

function StartSection({ board, shownLists, limit, loading, readOnly, phone }: { board: Board | null; shownLists: StartLists | null; limit: number; loading: boolean; readOnly: boolean; phone: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="bd-sec bd-sec-start" aria-label="Start here">
      {phone ? null : (
        <div className="bd-sec-head">
          <h2>Start here</h2>
          <span className="sub">Callings to fill and people to consider</span>
        </div>
      )}
      <div className="bd-sec-body">
        {readOnly ? null : (
          <div className="bd-start-actions">
            <Link href="/start" className="btn primary">
              <Icon name="plus" />
              Propose
            </Link>
            <button type="button" className="btn bd-add" onClick={() => setAdding(true)}>
              <Icon name="plus" />
              Add a calling
            </button>
          </div>
        )}
        <StartList id="open" board={board} shownLists={shownLists} limit={limit} loading={loading} />
        <StartList id="people" board={board} shownLists={shownLists} limit={limit} loading={loading} />
      </div>
      {adding ? <AddCallingDialog onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

// ---------- the complete section ----------

function CompleteSection({ changes, colours, phone, loading, completeDays, dragging, canDrop, emptied }: { changes: BoardChange[]; colours: Map<string, string>; phone: boolean; loading: boolean; completeDays: number; dragging: BoardChange | null; canDrop: boolean; emptied: Emptied }) {
  return (
    <section className="bd-sec bd-sec-complete" aria-label="Complete">
      {phone ? null : (
        <div className="bd-sec-head">
          <h2>Complete</h2>
          <span className="sub">Leaves the board after {plural(completeDays, 'day')}</span>
        </div>
      )}
      <div className="bd-sec-body">
        {phone ? <span className="sub">Leaves the board after {plural(completeDays, 'day')}</span> : null}
        {LANES.map((lane) => {
          const mine = cardsIn(changes, lane.id, 'complete');
          return (
            <DropZone
              key={lane.id}
              id={`drop:${lane.id}:complete`}
              data={{ lane: lane.id, stage: 'complete', label: `Complete, ${lane.name}` }}
              disabled={!canDrop || (!!dragging && dragging.kind !== lane.id)}
              className="bd-complete-lane"
              label={`Complete ${lane.name.toLowerCase()}`}
            >
              <h3 className="bd-lane-sub">{lane.name}</h3>
              <Cards changes={mine} colours={colours} phone={phone} loading={loading} emptied={emptied(lane.id, 'complete')} />
              {!loading && !mine.length && !emptied(lane.id, 'complete') ? <p className="bd-empty">None in the last {plural(completeDays, 'day')}</p> : null}
            </DropZone>
          );
        })}
      </div>
    </section>
  );
}

// ---------- the in-progress lanes ----------

/**
 * The two lanes share the column headers and the sideways scroll, and split the height between
 * them: each lane scrolls down on its own, so the Releases lane is always in view. The lane labels
 * sit in their own column outside the sideways scroll, so they stay visible too. Each label is a
 * button that closes or opens its lane; the choice is remembered on this device.
 */
function Lanes({ changes, colours, loading, dragging, canDrop, emptied }: { changes: BoardChange[]; colours: Map<string, string>; loading: boolean; dragging: BoardChange | null; canDrop: boolean; emptied: Emptied }) {
  const [view, setView] = useStored<LaneView>('board.lanes', 'both', LANE_VIEWS);
  // Only animate a change someone made, not the remembered choice coming back on load.
  const [animate, setAnimate] = useState(false);
  const toggle = (lane: Lane) => {
    setAnimate(true);
    setView(nextLaneView(view, lane));
  };
  const open = (lane: Lane) => view === 'both' || view === lane;
  return (
    <section className={`bd-middle lanes-${view} ${animate ? 'animate' : ''}`} aria-label="In progress">
      <div className="bd-lane-labels">
        <div className="bd-corner" aria-hidden="true" />
        {LANES.map((lane) => (
          <button
            key={lane.id}
            type="button"
            className={`bd-lanehead ${lane.id} ${open(lane.id) ? '' : 'closed'}`}
            aria-expanded={open(lane.id)}
            aria-controls={`lane-${lane.id}`}
            aria-label={lane.name}
            title={open(lane.id) ? `Hide ${lane.name.toLowerCase()}` : `Show ${lane.name.toLowerCase()}`}
            onClick={() => toggle(lane.id)}
          >
            <span className="bd-lanehead-icon" aria-hidden="true">
              <Icon name="chevron" />
            </span>
            <span className="bd-lanehead-name" aria-hidden="true">
              {lane.name}
            </span>
          </button>
        ))}
      </div>
      <div className="bd-scroll">
        <div className="bd-lanes">
          <div className="bd-colheads">
            {IN_PROGRESS.map((col, i) => (
              <h2 key={col.stage} className={`bd-colhead ${i % 2 ? 'alt' : ''}`}>
                {col.name}
              </h2>
            ))}
          </div>
          {LANES.map((lane) => (
            <LaneRow key={lane.id} lane={lane} open={open(lane.id)} onOpen={() => toggle(lane.id)} changes={changes} colours={colours} loading={loading} dragging={dragging} canDrop={canDrop} emptied={emptied} />
          ))}
        </div>
      </div>
    </section>
  );
}

function LaneRow({ lane, open, onOpen, changes, colours, loading, dragging, canDrop, emptied }: { lane: (typeof LANES)[number]; open: boolean; onOpen: () => void; changes: BoardChange[]; colours: Map<string, string>; loading: boolean; dragging: BoardChange | null; canDrop: boolean; emptied: Emptied }) {
  const count = IN_PROGRESS.reduce((n, col) => n + cardsIn(changes, lane.id, col.stage).length, 0);
  return (
    <section id={`lane-${lane.id}`} className={`bd-lane ${lane.id} ${open ? '' : 'closed'}`} aria-label={lane.name}>
      {open ? null : (
        // A wider target for the mouse and fingers; keyboards and screen readers use the lane's label button.
        <div className="bd-lane-closed" aria-hidden="true" onClick={onOpen}>
          <strong>{lane.name}</strong> hidden · {loading ? '…' : plural(count, 'card')} · <span className="bd-lane-show">Show</span>
        </div>
      )}
      <div className="bd-lane-grid" inert={!open}>
        {IN_PROGRESS.map((col, i) =>
          laneHas(lane.id, col.stage) ? (
            <DropZone
              key={col.stage}
              id={`drop:${lane.id}:${col.stage}`}
              data={{ lane: lane.id, stage: col.stage, label: `${col.name}, ${lane.name}` }}
              disabled={!canDrop || (!!dragging && dragging.kind !== lane.id)}
              className={`bd-cell ${lane.id} ${i % 2 ? 'alt' : ''}`}
              label={`${lane.name} in ${col.name}`}
            >
              <Cards changes={cardsIn(changes, lane.id, col.stage)} colours={colours} phone={false} loading={loading} emptied={emptied(lane.id, col.stage)} />
            </DropZone>
          ) : (
            <div key={col.stage} className={`bd-cell ${lane.id} skip ${i % 2 ? 'alt' : ''}`}>
              <span className="sub">Releases are not set apart</span>
            </div>
          ),
        )}
      </div>
    </section>
  );
}

/** On a phone: one stage, Calls then Releases. */
function PhoneStage({ stage, changes, colours, loading, emptied }: { stage: Stage; changes: BoardChange[]; colours: Map<string, string>; loading: boolean; emptied: Emptied }) {
  return (
    <div className="bd-phone-stage">
      {LANES.filter((l) => laneHas(l.id, stage)).map((lane) => {
        const mine = cardsIn(changes, lane.id, stage);
        return (
          <section key={lane.id} aria-label={lane.name} className={`bd-phone-lane ${lane.id}`}>
            <h3 className="bd-lane-sub">{lane.name}</h3>
            <Cards changes={mine} colours={colours} phone loading={loading} emptied={emptied(lane.id, stage)} />
            {!loading && !mine.length && !emptied(lane.id, stage) ? <p className="bd-empty">No {lane.name.toLowerCase()} here</p> : null}
          </section>
        );
      })}
    </div>
  );
}

// ---------- the screen ----------

function BoardScreen() {
  const { board, loading, readOnly } = useBoard();
  const { move } = useActions();
  const phone = useMedia('(max-width: 699px)');
  const tablet = useMedia('(max-width: 1199px)');
  const [tab, setTab] = useStored<string>(
    'calling-tracker.board.tab2',
    'start',
    TABS.map((t) => t.id),
  );
  const [dragging, setDragging] = useState<BoardChange | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const colours = useMemo(() => orgColours(board), [board]);

  // The filters live in the address, so a reload or a shared link keeps them.
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const filters = useMemo(() => parseFilters(params), [params]);
  const setFilters = useCallback((next: BoardFilters) => router.replace(`${pathname}${filtersQuery(next, params.toString())}`, { scroll: false }), [router, pathname, params]);
  const people = useMemo(() => personOptions(board), [board]);
  const callings = useMemo(() => callingOptions(board), [board]);
  const shown = useMemo(() => (board ? filterBoard(board, filters) : null), [board, filters]);
  const filtered = isFiltered(filters);
  const changes = shown?.changes ?? [];
  const emptied = useCallback<Emptied>((lane, stage) => filtered && !!board && cardsIn(board.changes, lane, stage).length > 0 && cardsIn(changes, lane, stage).length === 0, [filtered, board, changes]);
  const summary = filterSummary(filters, { person: optionLabel(people, filters.person), calling: optionLabel(callings, filters.calling) }, shown?.heldHidden ?? 0);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    keyboardTarget = null;
    setDragging(null);
    const change = dragged(active.data.current);
    const target = over?.data.current as DropData | undefined;
    if (!change || !target || target.lane !== change.kind || target.stage === change.stage) return;
    void move(change, target.stage);
  }

  useEffect(() => {
    tabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab, phone]);

  const waiting = loading || !board;
  if (!loading && !board) return <div className="empty">The board could not be loaded. Check your connection and reload the page.</div>;
  const canDrop = !readOnly;
  const limit = phone ? Infinity : tablet ? 3 : 5;
  const completeDays = board?.completeDays ?? 7;

  return (
    <>
      <FilterBar filters={filters} onChange={setFilters} people={people} callings={callings} summary={summary} phone={phone} />
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        autoScroll={!phone}
        accessibility={{ announcements, screenReaderInstructions }}
        onDragStart={({ active }) => {
          keyboardTarget = null;
          setDragging(dragged(active.data.current) ?? null);
        }}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          keyboardTarget = null;
          setDragging(null);
        }}
      >
        {phone ? (
          <>
            <div className="bd-tabs" role="tablist" aria-label="Board sections" ref={tabsRef}>
              {TABS.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`bd-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls="bd-tabpanel"
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => {
                    const next = e.key === 'ArrowRight' ? TABS[i + 1] : e.key === 'ArrowLeft' ? TABS[i - 1] : undefined;
                    if (!next) return;
                    e.preventDefault();
                    setTab(next.id);
                    document.getElementById(`bd-tab-${next.id}`)?.focus();
                  }}
                >
                  {t.name}
                </button>
              ))}
            </div>
            <div id="bd-tabpanel" role="tabpanel" aria-labelledby={`bd-tab-${tab}`} className={`bd-phone tab-${tab}`}>
              {tab === 'start' ? (
                <StartSection board={board} shownLists={shown} limit={limit} loading={waiting} readOnly={readOnly} phone />
              ) : tab === 'complete' ? (
                <CompleteSection changes={changes} colours={colours} phone loading={waiting} completeDays={completeDays} dragging={null} canDrop={false} emptied={emptied} />
              ) : (
                <PhoneStage stage={tab as Stage} changes={changes} colours={colours} loading={waiting} emptied={emptied} />
              )}
            </div>
            {canDrop ? (
              <div className={`bd-dock ${dragging ? 'on' : ''}`} aria-hidden={!dragging}>
                <span className="label">Drop on a stage</span>
                <div className="bd-dock-grid">
                  {ORDER.filter((s) => !dragging || laneHas(dragging.kind, s)).map((s) => (
                    <DropZone key={s} id={`dock:${s}`} data={{ lane: dragging?.kind ?? 'call', stage: s, label: stageName(s) }} className={`bd-dock-target ${dragging?.stage === s ? 'here' : ''}`}>
                      {DOCK_NAMES[s]}
                    </DropZone>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="bd-board">
            <StartSection board={board} shownLists={shown} limit={limit} loading={waiting} readOnly={readOnly} phone={false} />
            <Lanes changes={changes} colours={colours} loading={waiting} dragging={dragging} canDrop={canDrop} emptied={emptied} />
            <CompleteSection changes={changes} colours={colours} phone={false} loading={waiting} completeDays={completeDays} dragging={dragging} canDrop={canDrop} emptied={emptied} />
          </div>
        )}
        <DragOverlay dropAnimation={null} modifiers={phone ? [aboveFinger] : undefined}>
          {dragging ? <CardGhost change={dragging} colour={orgColour(colours, dragging.organization)} phone={phone} /> : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}

/** Short names for the phone's drop targets. */
const DOCK_NAMES: Record<Stage, string> = { pray: 'Pray', schedule: 'Schedule', ready: 'Announce', record: 'Record', set_apart: 'Set apart', complete: 'Complete' };

export default function Page() {
  return (
    <BoardActions>
      <Suspense fallback={<div className="empty">Loading…</div>}>
        <BoardScreen />
      </Suspense>
      <CardPanel />
    </BoardActions>
  );
}
