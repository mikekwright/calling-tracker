'use client';
// One card: the changes of a person (or a calling) that share a stage.
import { useDraggable } from '@dnd-kit/core';
import { useBoard, type BoardChange } from '../../ui/api';
import { Avatar, Badge, Chip, Grip, Icon, plural } from '../../ui/components';
import { useActions } from './actions';
import { alsoIn, dayLabel, nextStep, stageLeader, stageName, type CardData } from './model';

const unique = <T,>(items: T[]) => [...new Set(items)];

/** The small facts under the chips: who is responsible, dates, and anything that needs attention. */
function CardFacts({ card, all }: { card: CardData; all: BoardChange[] }) {
  const { changes, stage } = card;
  const leaders = unique(changes.map((c) => stageLeader(c)?.name).filter((n): n is string => !!n));
  const appointments = stage === 'schedule' ? unique(changes.map((c) => c.appointmentAt).filter(Boolean)) : [];
  const announce = stage === 'ready' || stage === 'record' ? unique(changes.map((c) => c.announceOn).filter(Boolean)) : [];
  const thinking = changes.find((c) => c.response === 'thinking' && !c.onHold);
  const holdNotes = unique(changes.filter((c) => c.onHold).map((c) => c.holdNote));
  const elsewhere = alsoIn(card, all);
  const daysLeft = changes.map((c) => c.daysLeft).filter((d): d is number => d !== null);
  const when = [...appointments, ...(leaders.length ? announce.map(dayLabel) : [])];

  return (
    <div className="bd-facts">
      {leaders.map((name, i) => (
        <span key={name} className="bd-who">
          <Avatar name={name} small />
          <span>
            {name}
            {i === leaders.length - 1 && when.length ? ` · ${when.join(', ')}` : ''}
          </span>
        </span>
      ))}
      {!leaders.length && appointments.length ? <Badge icon="clock">{appointments.join(', ')}</Badge> : null}
      {changes.some((c) => c.needsAssignee) ? <Badge warn>Needs assignee</Badge> : null}
      {!leaders.length ? announce.map((d) => (
        <Badge key={d} icon="clock">
          {dayLabel(d)}
        </Badge>
      )) : null}
      {thinking ? <Badge>Thinking · {plural(thinking.daysInStage, 'day')}</Badge> : null}
      {holdNotes.map((n) => (
        <Badge key={n} warn>
          On hold: {n}
        </Badge>
      ))}
      {card.view === 'person'
        ? changes.map((c) =>
            c.replaces ? (
              <Badge key={c.id} icon="link">
                Replaces {c.replaces}
              </Badge>
            ) : c.replacedBy ? (
              <Badge key={c.id} icon="link">
                Replaced by {c.replacedBy}
              </Badge>
            ) : null,
          )
        : null}
      {elsewhere.map((s) => (
        <Badge key={s} icon="link">
          Also in {stageName(s)}
        </Badge>
      ))}
      {daysLeft.length ? <Badge>{plural(Math.max(...daysLeft), 'day')} left</Badge> : null}
    </div>
  );
}

function CardChips({ card, phone }: { card: CardData; phone: boolean }) {
  return (
    <div className="bd-chips">
      {card.changes.map((c) =>
        phone ? (
          <div key={c.id} className="bd-chip-row">
            <Chip kind={c.kind} word />
            <span>{card.view === 'person' ? c.callingTitle : c.personName}</span>
          </div>
        ) : (
          <Chip key={c.id} kind={c.kind}>
            {card.view === 'person' ? c.callingTitle : `${c.kind === 'call' ? 'In' : 'Out'} · ${c.personName}`}
          </Chip>
        ),
      )}
    </div>
  );
}

/** What follows the card under the pointer while it is dragged. */
export function CardGhost({ card, phone }: { card: CardData; phone: boolean }) {
  if (phone) {
    return (
      <div className="bd-ghost-phone">
        <strong>{card.title}</strong>
        <span>{plural(card.changes.length, 'change')}</span>
      </div>
    );
  }
  return (
    <div className="card bd-card ghost">
      <div className="bd-card-head">
        <span className="bd-card-title">{card.title}</span>
      </div>
      <CardChips card={card} phone={false} />
    </div>
  );
}

export function BoardCard({ card, phone }: { card: CardData; phone: boolean }) {
  const { board, readOnly } = useBoard();
  const { panel, openPanel, advance, respond } = useActions();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({ id: card.id, data: { card }, disabled: readOnly });
  const selected = panel?.view === card.view && panel.entityId === card.entityId;
  const step = readOnly ? null : nextStep(card);
  const open = () => openPanel({ view: card.view, entityId: card.entityId });

  return (
    <article
      ref={setNodeRef}
      className={`card bd-card ${phone ? 'phone' : ''} ${selected ? 'selected' : ''} ${isDragging ? 'dragging' : ''} ${readOnly ? '' : 'movable'}`}
      {...listeners}
      onClick={(e) => {
        // The buttons inside the card do their own thing.
        if (!(e.target as HTMLElement).closest('[data-own]')) open();
      }}
    >
      <div className="bd-card-head">
        {phone && card.view === 'person' ? <Avatar name={card.title} /> : null}
        <div className="grow stack" style={{ gap: 0 }}>
          <button type="button" className="bd-card-title" aria-label={`${card.title}, ${plural(card.changes.length, 'change')} in ${stageName(card.stage)}. Open card`}>
            {card.title}
          </button>
          {card.subtitle ? <span className="sub bd-card-sub">{card.subtitle}</span> : null}
        </div>
        {readOnly ? null : (
          <button type="button" ref={setActivatorNodeRef} {...attributes} data-own className="bd-grip" aria-label={`Move ${card.title}`}>
            <Grip />
          </button>
        )}
      </div>
      <CardChips card={card} phone={phone} />
      <CardFacts card={card} all={board?.changes ?? []} />
      {step || phone ? (
        <div className="bd-card-actions" data-own>
          {step?.kind === 'advance' ? (
            <button type="button" className="btn soft grow bd-wrap" onClick={() => void advance(card.changes.filter((c) => !c.onHold))} aria-label={`Move ${card.title} to ${step.label}`}>
              <span>{step.label}</span>
              <Icon name="right" />
            </button>
          ) : step?.kind === 'response' ? (
            <button type="button" className="btn soft grow bd-wrap" onClick={() => respond(card.changes.filter((c) => !c.onHold), undefined, card)} aria-label={`Record response for ${card.title}`}>
              <span>Record response</span>
              <Icon name="right" />
            </button>
          ) : (
            <span className="grow" />
          )}
          {phone ? (
            <button type="button" className="btn" onClick={open} aria-label={`Open ${card.title}`}>
              Open
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
