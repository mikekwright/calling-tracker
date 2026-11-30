'use client';
// One card: one change. A header band with the person's name, coloured by the calling's organization,
// the calling as the title, who is responsible now, and the hold and next-step buttons at the bottom.
// A card on hold gets a thick red frame, a red header band that says "On hold", a hatched body and an
// "On hold" ribbon across its bottom-left corner.
import { useDraggable } from '@dnd-kit/core';
import type { CSSProperties } from 'react';
import { useBoard, type BoardChange } from '../../ui/api';
import { Avatar, Grip, Icon, plural } from '../../ui/components';
import { useActions } from './actions';
import { cardTitle, cardWhen, describe, nextStep, stageHasLeader, stageLeader, stageName } from './model';

function Assigned({ change: c }: { change: BoardChange }) {
  const when = cardWhen(c);
  const leader = stageLeader(c);
  if (c.stage === 'complete') {
    return <span className="bd-assigned sub">{c.daysLeft === null ? 'Complete' : `Leaves the board in ${plural(c.daysLeft, 'day')}`}</span>;
  }
  if (!stageHasLeader(c.stage) && !when) return null;
  return (
    <div className="bd-assigned">
      {stageHasLeader(c.stage) ? (
        leader ? (
          <span className="bd-who">
            <Avatar name={leader.name} small />
            <span>{leader.name}</span>
          </span>
        ) : (
          <span className="bd-who none">No one yet</span>
        )
      ) : null}
      {when ? (
        <span className="bd-when-line">
          <Icon name="clock" size={14} />
          {when}
        </span>
      ) : null}
    </div>
  );
}

/** What follows the pointer while a card is dragged. */
export function CardGhost({ change: c, colour, phone }: { change: BoardChange; colour: string; phone: boolean }) {
  return (
    <div className={`bd-card ghost ${phone ? 'phone' : ''}`} style={{ '--org': colour } as CSSProperties}>
      <div className="bd-band">
        <span className="bd-name">{c.personName}</span>
      </div>
      <div className="bd-title">{cardTitle(c)}</div>
    </div>
  );
}

export function BoardCard({ change: c, colour, phone }: { change: BoardChange; colour: string; phone: boolean }) {
  const { readOnly } = useBoard();
  const { panel, openPanel, advance, respond, hold } = useActions();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({ id: c.id, data: { change: c }, disabled: readOnly || c.status !== 'active' });
  const step = readOnly ? null : nextStep(c);
  const active = c.status === 'active';
  const what = describe(c);
  const canHold = !readOnly && active && !c.onHold && c.stage !== 'complete';
  const canUnhold = !readOnly && active && c.onHold;

  return (
    <article
      ref={setNodeRef}
      className={`bd-card ${phone ? 'phone' : ''} ${c.onHold ? 'held' : ''} ${panel === c.id ? 'selected' : ''} ${isDragging ? 'dragging' : ''} ${readOnly || !active ? '' : 'movable'}`}
      style={{ '--org': colour } as CSSProperties}
      aria-label={`${what}, ${stageName(c.stage)}${c.onHold ? ', on hold' : ''}`}
      {...listeners}
    >
      <button type="button" className="bd-open" onClick={() => openPanel(c.id)} aria-label={`Open ${what}`}>
        <span className="bd-band">
          {c.onHold ? (
            <span className="bd-band-hold" aria-hidden="true">
              On hold
            </span>
          ) : null}
          <span className="bd-name">{c.personName}</span>
        </span>
        <span className="bd-title">{cardTitle(c)}</span>
      </button>
      {readOnly || !active ? null : (
        <button type="button" ref={setActivatorNodeRef} {...attributes} className="bd-grip" aria-label={`Move ${what}`}>
          <Grip />
        </button>
      )}
      <div className="bd-card-body">
        <Assigned change={c} />
        {c.onHold ? (
          <p className="bd-hold">
            <strong>On hold</strong>
            <span>{c.holdNote}</span>
          </p>
        ) : null}
      </div>
      {canHold || canUnhold || step ? (
        <div className="bd-card-actions">
          {canHold ? (
            <button type="button" className="btn bd-hold-btn" onClick={() => hold(c)} aria-label={`Put ${what} on hold`}>
              Put on hold
            </button>
          ) : (
            <span />
          )}
          {canUnhold ? (
            <button type="button" className="btn bd-step" onClick={() => hold(c)} aria-label={`Take ${what} off hold`}>
              Take off hold
            </button>
          ) : step ? (
            <button
              type="button"
              className="btn primary bd-step"
              onClick={() => (step.kind === 'response' ? respond(c) : void advance(c))}
              aria-label={step.kind === 'response' ? `Record response for ${what}` : `Move ${what} to ${step.label}`}
            >
              <span>{step.label}</span>
              <Icon name="right" />
            </button>
          ) : null}
        </div>
      ) : null}
      {c.onHold ? (
        <span className="bd-ribbon" aria-hidden="true">
          On hold
        </span>
      ) : null}
    </article>
  );
}
