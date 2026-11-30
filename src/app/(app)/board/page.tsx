'use client';
// The board. Eight columns on a desktop, four per row on a tablet, one at a time on a phone.
// Cards move by dragging, by the next-step button, or from the card panel; all three call the same API.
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
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { COLUMNS } from '@/domain/stages';
import type { Stage } from '@/domain/types';
import { useBoard, type Board, type BoardOpening } from '../../ui/api';
import { Badge, Icon, SeatMark, plural } from '../../ui/components';
import { BoardActions, useActions } from './actions';
import { BoardCard, CardGhost } from './BoardCard';
import { CardPanel } from './CardPanel';
import { DOCK_TARGETS, ageLabel, buildCards, stageName, type CardData, type View } from './model';
import './board.css';

const START_COLUMNS = [
  { id: 'open', name: 'Open callings' },
  { id: 'people', name: 'People without a calling' },
];
const TABS = [...START_COLUMNS, ...COLUMNS.map((c) => ({ id: c.id, name: c.name }))];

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

type DropData = { stage: Stage; label: string } | { declined: true; label: string };
const DROP_ORDER = ['pray', 'schedule', 'ready', 'hold', 'declined', 'record', 'set_apart', 'complete'];
/** With the keyboard, arrow keys step from one drop target to the next instead of nudging by pixels. */
let keyboardTarget: string | null = null;
const coordinateGetter: KeyboardCoordinateGetter = (event, { context }) => {
  const step = event.code === 'ArrowRight' || event.code === 'ArrowDown' ? 1 : event.code === 'ArrowLeft' || event.code === 'ArrowUp' ? -1 : 0;
  if (!step) return undefined;
  event.preventDefault();
  const { droppableRects, active, collisionRect } = context;
  const idOf = (key: string) => (droppableRects.has(`drop:${key}`) ? `drop:${key}` : droppableRects.has(`dock:${key}`) ? `dock:${key}` : null);
  const here = keyboardTarget?.split(':')[1] ?? (active?.data.current?.card as CardData | undefined)?.stage ?? DROP_ORDER[0];
  for (let i = DROP_ORDER.indexOf(here) + step; i >= 0 && i < DROP_ORDER.length; i += step) {
    const id = idOf(DROP_ORDER[i]);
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

const titleOf = (data: unknown) => (data as { card?: CardData } | undefined)?.card?.title ?? 'The card';
const labelOf = (data: unknown) => (data as DropData | undefined)?.label ?? 'a stage';
const announcements: Announcements = {
  onDragStart: ({ active }) => `Picked up ${titleOf(active.data.current)}.`,
  onDragOver: ({ active, over }) => (over ? `${titleOf(active.data.current)} is over ${labelOf(over.data.current)}.` : `${titleOf(active.data.current)} is not over a stage.`),
  onDragEnd: ({ active, over }) => (over ? `Dropped ${titleOf(active.data.current)} on ${labelOf(over.data.current)}.` : `${titleOf(active.data.current)} was put back.`),
  onDragCancel: ({ active }) => `Stopped moving ${titleOf(active.data.current)}.`,
};
const screenReaderInstructions = { draggable: 'Press Space to pick up this card. Use the arrow keys to choose a stage, Space to drop it there, or Escape to leave it where it was.' };

function DropZone({ id, data, disabled, className = '', children }: { id: string; data: DropData; disabled?: boolean; className?: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, data, disabled });
  return (
    <div ref={setNodeRef} className={`${className} ${isOver ? 'over' : ''}`}>
      {children}
    </div>
  );
}

// ---------- columns ----------

function ColumnHead({ name, count, note }: { name: string; count: number | null; note?: string }) {
  return (
    <div className="bd-col-head">
      <div className="row" style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <h2>{name}</h2>
        {count === null ? null : (
          <span className="count" aria-label={plural(count, 'item')}>
            {count}
          </span>
        )}
      </div>
      {note ? <span className="sub">{note}</span> : null}
    </div>
  );
}

function CardList({ cards, phone, loading }: { cards: CardData[]; phone: boolean; loading: boolean }) {
  if (loading) return <p className="bd-none">Loading…</p>;
  if (!cards.length) return <p className="bd-none">Nothing here</p>;
  return (
    <>
      {cards.map((card) => (
        <BoardCard key={card.id} card={card} phone={phone} />
      ))}
    </>
  );
}

function StageColumn({ column, cards, phone, loading, completeDays, canDrop }: { column: (typeof COLUMNS)[number]; cards: CardData[]; phone: boolean; loading: boolean; completeDays: number; canDrop: boolean }) {
  const head = phone ? null : <ColumnHead name={column.name} count={loading ? null : cards.length} note={column.id === 'complete' ? `Leaves after ${plural(completeDays, 'day')}` : undefined} />;
  if (column.id !== 'response') {
    const stage = column.stages[0];
    return (
      <DropZone id={`drop:${stage}`} data={{ stage, label: column.name }} disabled={!canDrop} className="bd-col">
        <section aria-label={column.name} className="bd-col-body">
          {head}
          {phone && column.id === 'complete' ? <span className="sub">Leaves after {plural(completeDays, 'day')}</span> : null}
          <CardList cards={cards} phone={phone} loading={loading} />
        </section>
      </DropZone>
    );
  }
  return (
    <div className="bd-col">
      <section aria-label={column.name} className="bd-col-body">
        {head}
        {column.stages.map((stage) => {
          const mine = cards.filter((c) => c.stage === stage);
          return (
            <DropZone key={stage} id={`drop:${stage}`} data={{ stage, label: stageName(stage) }} disabled={!canDrop} className="bd-section">
              <div className="bd-section-head">
                <h3 className="label">{stageName(stage)}</h3>
                {loading ? null : (
                  <span className="label" aria-label={plural(mine.length, 'item')}>
                    {mine.length}
                  </span>
                )}
              </div>
              <CardList cards={mine} phone={phone} loading={loading} />
            </DropZone>
          );
        })}
        {canDrop ? (
          <DropZone id="drop:declined" data={{ declined: true, label: 'Declined' }} className="bd-declined">
            <Icon name="close" />
            <span>Declined: drop here</span>
          </DropZone>
        ) : null}
      </section>
    </div>
  );
}

function openingSeat(o: BoardOpening, today: string) {
  if (o.opensWith) return <SeatMark seat="open">Opens with {o.opensWith}</SeatMark>;
  if (o.seat === 'shared') return <SeatMark seat="shared">Shared · {o.holders.length} serving</SeatMark>;
  if (o.seat === 'filled') return <SeatMark seat="filled">Filled · {o.holders.map((h) => h.name).join(', ')}</SeatMark>;
  return <SeatMark seat="open">Open · {ageLabel(o.createdAt, today)}</SeatMark>;
}

/** Open again because the person called to it declined. */
const returned = (o: BoardOpening) => o.proposals.some((p) => p.status === 'declined');

function StartColumn({ id, board, limit, phone, loading }: { id: string; board: Board | null; limit: number; phone: boolean; loading: boolean }) {
  const name = START_COLUMNS.find((c) => c.id === id)?.name ?? '';
  const total = id === 'open' ? (board?.openings.length ?? 0) : (board?.peopleWithoutCalling.length ?? 0);
  const [all, setAll] = useState(false);
  // A calling that came back after a declined call goes first, and is always in view:
  // otherwise it can sit under "N more" and look as if the decline did not put it back.
  const openings = useMemo(() => {
    const list = board?.openings ?? [];
    return [...list.filter(returned), ...list.filter((o) => !returned(o))];
  }, [board]);
  const shown = all ? Infinity : id === 'open' ? Math.max(limit, openings.filter(returned).length) : limit;
  const more = Math.max(0, total - shown);
  return (
    <div className="bd-col start">
      <section aria-label={name} className="bd-col-body">
        {phone ? null : <ColumnHead name={name} count={loading ? null : total} />}
        {loading || !board ? (
          <p className="bd-none">Loading…</p>
        ) : total === 0 ? (
          <p className="bd-none">Nothing here</p>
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
          board.peopleWithoutCalling.slice(0, shown).map((p) => (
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
    </div>
  );
}

// ---------- the screen ----------

function BoardScreen() {
  const { board, loading, readOnly } = useBoard();
  const { move, respond } = useActions();
  const phone = useMedia('(max-width: 699px)');
  const tablet = useMedia('(max-width: 1199px)');
  const [view, setView] = useStored<View>('calling-tracker.board.view', 'person', ['person', 'calling']);
  const [tab, setTab] = useStored<string>(
    'calling-tracker.board.tab',
    'open',
    TABS.map((t) => t.id),
  );
  const [dragging, setDragging] = useState<CardData | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  const cards = useMemo(() => buildCards(board?.changes ?? [], view), [board, view]);
  const cardsOf = (stages: Stage[]) => cards.filter((c) => stages.includes(c.stage));
  const countOf = (id: string) => (id === 'open' ? (board?.openings.length ?? 0) : id === 'people' ? (board?.peopleWithoutCalling.length ?? 0) : cardsOf(COLUMNS.find((c) => c.id === id)?.stages ?? []).length);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    keyboardTarget = null;
    setDragging(null);
    const card = (active.data.current as { card?: CardData } | undefined)?.card;
    const target = over?.data.current as DropData | undefined;
    if (!card || !target) return;
    if ('declined' in target) respond(card.changes, 'declined', card);
    else if (target.stage !== card.stage) void move(card.changes, target.stage);
  }

  useEffect(() => {
    tabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [tab, phone]);

  const waiting = loading || !board;
  if (!loading && !board) return <div className="empty">The board could not be loaded. Check your connection and reload the page.</div>;
  const canDrop = !readOnly;
  const limit = phone ? Infinity : tablet ? 3 : 5;
  const columnFor = (id: string) => {
    if (id === 'open' || id === 'people') return <StartColumn key={id} id={id} board={board} limit={limit} phone={phone} loading={waiting} />;
    const column = COLUMNS.find((c) => c.id === id);
    return column ? <StageColumn key={id} column={column} cards={cardsOf(column.stages)} phone={phone} loading={waiting} completeDays={board?.completeDays ?? 7} canDrop={canDrop && !phone} /> : null;
  };

  return (
    <>
      <div className="page-head bd-head">
        <div className="bd-toggle" role="group" aria-label="Group cards">
          <button type="button" aria-pressed={view === 'person'} onClick={() => setView('person')}>
            By person
          </button>
          <button type="button" aria-pressed={view === 'calling'} onClick={() => setView('calling')}>
            By calling
          </button>
        </div>
        {readOnly ? null : (
          <Link href="/start" className="btn primary bd-propose">
            <Icon name="plus" />
            Propose
          </Link>
        )}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        autoScroll={!phone}
        accessibility={{ announcements, screenReaderInstructions }}
        onDragStart={({ active }) => {
          keyboardTarget = null;
          setDragging((active.data.current as { card?: CardData } | undefined)?.card ?? null);
        }}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          keyboardTarget = null;
          setDragging(null);
        }}
      >
        {phone ? (
          <>
            <div className="bd-tabs" role="tablist" aria-label="Stages" ref={tabsRef}>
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
                  {waiting ? null : <span className="count">{countOf(t.id)}</span>}
                </button>
              ))}
            </div>
            <div id="bd-tabpanel" role="tabpanel" aria-labelledby={`bd-tab-${tab}`} className="bd-phone">
              {columnFor(tab)}
            </div>
            {canDrop ? (
              <div className={`bd-dock ${dragging ? 'on' : ''}`} aria-hidden={!dragging}>
                <span className="label">Drop on a stage</span>
                <div className="bd-dock-grid">
                  {DOCK_TARGETS.map((t) => (
                    <DropZone key={t.stage} id={`dock:${t.stage}`} data={{ stage: t.stage, label: stageName(t.stage) }} className={`bd-dock-target ${dragging?.stage === t.stage ? 'here' : ''}`}>
                      {t.label}
                    </DropZone>
                  ))}
                  <DropZone id="dock:declined" data={{ declined: true, label: 'Declined' }} className="bd-dock-target declined">
                    Declined
                  </DropZone>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="bd-groups">
              <span style={{ gridColumn: 'span 2' }}>Start here</span>
              <span style={{ gridColumn: 'span 5' }}>In progress</span>
              <span>Done</span>
            </div>
            <div className="bd-grid">{TABS.map((t) => columnFor(t.id))}</div>
          </>
        )}
        <DragOverlay dropAnimation={null} modifiers={phone ? [aboveFinger] : undefined}>{dragging ? <CardGhost card={dragging} phone={phone} /> : null}</DragOverlay>
      </DndContext>
    </>
  );
}

export default function Page() {
  return (
    <BoardActions>
      <BoardScreen />
      <CardPanel />
    </BoardActions>
  );
}
