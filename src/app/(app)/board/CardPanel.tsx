'use client';
// The card panel: every change for one person (or one calling), each with its own stage.
// Moving one change on its own is how a card is split; "Move all to" puts them back together.
import { useEffect, useId, useRef, useState } from 'react';
import type { Stage } from '@/domain/types';
import { api, useBoard, type BoardChange, type Leader } from '../../ui/api';
import { Badge, Chip, Icon, SidePanel, plural } from '../../ui/components';
import { useActions } from './actions';
import { History } from './PersonRecord';
import { LEADER_FIELD, STAGE_OPTIONS, buildCards, dayLabel, entityChanges, needsGroup, nextStep, stageName, type View } from './model';

const RESPONSE_STAGES: Stage[] = ['schedule', 'ready'];

export function CardPanel() {
  const { board, readOnly } = useBoard();
  const { panel, closePanel, dialogOpen, move, advance, respond, openRecord } = useActions();
  const body = useRef<HTMLDivElement>(null);
  const changes = board && panel ? entityChanges(board, panel) : [];
  const ids = changes.map((c) => c.id).join(',');
  const version = board?.version;
  const [history, setHistory] = useState<{ id: number; at: string; actor: string; summary: string }[] | null>(null);
  const moveAllId = useId();

  const key = panel ? `${panel.view}:${panel.entityId}` : '';
  useEffect(() => {
    if (key) body.current?.closest('.sidepanel')?.querySelector<HTMLElement>('button')?.focus();
  }, [key]);
  // Nothing left for this person or calling (cancelled, or archived): close.
  useEffect(() => {
    if (panel && board && !ids) closePanel();
  }, [panel, board, ids, closePanel]);
  useEffect(() => {
    if (!ids) return;
    let stop = false;
    api<{ id: number; at: string; actor: string; summary: string }[]>('GET', `history?changeIds=${encodeURIComponent(ids)}`)
      .then((h) => !stop && setHistory(h))
      .catch(() => !stop && setHistory([]));
    return () => {
      stop = true;
    };
  }, [ids, version]);

  if (!board || !panel || !changes.length) return null;
  const view = panel.view;
  const title = view === 'person' ? changes[0].personName : changes[0].callingTitle;
  const cards = buildCards(changes, view);
  const people = [...new Map(changes.map((c) => [c.personId, c.personName])).entries()];
  const where = cards.length === 1 ? `in ${stageName(cards[0].stage)}` : `in ${cards.length} places on the board`;

  return (
    <SidePanel title={title} subtitle={`${view === 'calling' ? `${changes[0].organization} · ` : ''}${plural(changes.length, 'change')} · ${where}`} onClose={dialogOpen ? () => {} : closePanel}>
      <div ref={body} className="stack" style={{ gap: 12 }}>
        <h3 className="label">{changes.length > 1 ? 'Each change has its own stage' : 'This change'}</h3>
        {changes.map((c) => (
          <ChangeBlock key={c.id} change={c} view={view} leaders={board.leaders} readOnly={readOnly} />
        ))}
      </div>

      {changes.length > 1 && !readOnly ? (
        <div className="bd-together">
          <div className="stack grow" style={{ gap: 2 }}>
            <label htmlFor={moveAllId} style={{ fontWeight: 600 }}>
              Keep them together
            </label>
            <span className="sub">Changes in the same stage show as one card.</span>
          </div>
          <select
            id={moveAllId}
            className="input"
            value=""
            onChange={(e) => {
              if (e.target.value) void move(changes, e.target.value as Stage);
            }}
          >
            <option value="">Move all to…</option>
            {STAGE_OPTIONS.map((o) => (
              <option key={o.stage} value={o.stage}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {readOnly ? null : (
        <div className="stack">
          {cards.map((card) => {
            const step = nextStep(card);
            const free = card.changes.filter((c) => !c.onHold);
            const answerable = RESPONSE_STAGES.includes(card.stage) ? [...new Map(free.map((c) => [c.personId, c.personName])).entries()] : [];
            if (!step && !answerable.length) return null;
            return (
              <div key={card.id} className="stack">
                {cards.length > 1 ? <span className="sub">From {stageName(card.stage)}</span> : null}
                {step?.kind === 'advance' ? (
                  <button type="button" className="btn primary block bd-wrap" onClick={() => void advance(free)}>
                    <span>{step.label}</span>
                    <Icon name="right" />
                  </button>
                ) : null}
                {answerable.map(([personId, name]) => (
                  <button
                    key={personId}
                    type="button"
                    className={`btn block bd-wrap ${step?.kind === 'response' ? 'primary' : ''}`}
                    onClick={() =>
                      respond(
                        free.filter((c) => c.personId === personId),
                        undefined,
                        card,
                      )
                    }
                  >
                    Record response{answerable.length > 1 ? ` · ${name}` : ''}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      <div className="stack">
        {people.map(([personId, name]) => (
          <button key={personId} type="button" className="btn soft block bd-wrap" onClick={() => openRecord(personId)}>
            <Icon name="person" />
            <span>{name}&rsquo;s record</span>
          </button>
        ))}
      </div>

      <section className="stack" aria-label="History">
        <h3 className="label">History</h3>
        {history ? <History items={history} /> : <p className="sub">Loading…</p>}
      </section>
    </SidePanel>
  );
}

function ChangeBlock({ change: c, view, leaders, readOnly }: { change: BoardChange; view: View; leaders: Leader[]; readOnly: boolean }) {
  const { act } = useBoard();
  const { move } = useActions();
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // The keyboard follows the confirmation: onto "Keep it" when it opens, back to the button when it is kept.
  useEffect(() => {
    if (confirming) keepButton.current?.focus();
    else if (wasConfirming.current) cancelButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const active = c.status === 'active';
  // A change on hold cannot be changed until it is taken off hold.
  const editable = active && !readOnly && !c.onHold;
  const leader = LEADER_FIELD[c.stage];
  const group = needsGroup(c.stage);
  const what = `${c.personName}'s ${c.kind === 'call' ? 'call as' : 'release as'} ${c.callingTitle}`;
  const patch = (body: Record<string, string | null>, done = 'Saved.') => act(() => api('PATCH', `changes/${encodeURIComponent(c.id)}`, body), done);

  return (
    <div className="bd-change">
      <div className="row">
        <Chip kind={c.kind} word />
        <strong className="grow">{view === 'person' ? c.callingTitle : c.personName}</strong>
      </div>

      <div className="bd-stage-row">
        {readOnly ? (
          <>
            <span>Stage</span>
            <span style={{ fontWeight: 400 }}>{STAGE_OPTIONS.find((o) => o.stage === c.stage)?.label}</span>
          </>
        ) : (
          <>
            <label htmlFor={`${id}-stage`}>Stage</label>
            <select id={`${id}-stage`} className="input" value={c.stage} onChange={(e) => void move([c], e.target.value as Stage)}>
            {STAGE_OPTIONS.map((o) => (
              <option key={o.stage} value={o.stage}>
                {o.label}
              </option>
            ))}
            </select>
          </>
        )}
      </div>

      <div className="row wrap">
        {c.needsAssignee ? <Badge warn>Needs assignee</Badge> : null}
        {c.response === 'thinking' ? <Badge>Thinking · {plural(c.daysInStage, 'day')}</Badge> : null}
        {c.response === 'accepted' && c.stage === 'ready' ? <Badge icon="check">Accepted</Badge> : null}
        {c.announceOn && active ? <Badge icon="clock">{dayLabel(c.announceOn)}</Badge> : null}
        {c.replaces ? <Badge icon="link">Replaces {c.replaces}</Badge> : null}
        {c.replacedBy ? <Badge icon="link">Replaced by {c.replacedBy}</Badge> : null}
        {c.daysLeft !== null ? <Badge>{plural(c.daysLeft, 'day')} left</Badge> : null}
        {readOnly && leader && c[leader.field] ? <Badge icon="person">{c[leader.field]?.name}</Badge> : null}
        {readOnly && c.stage === 'schedule' && c.appointmentAt ? <Badge icon="clock">{c.appointmentAt}</Badge> : null}
      </div>
      {c.onHold ? <p className="bd-hold-note">On hold: {c.holdNote}</p> : null}
      {readOnly && c.note ? <p className="sub">{c.note}</p> : null}
      {active && !readOnly ? <HoldControl change={c} what={what} /> : null}

      {editable ? (
        <div className="bd-fields">
          {leader && group ? (
            <div className="field">
              <label htmlFor={`${id}-who`}>{leader.label}</label>
              <select id={`${id}-who`} className="input" value={c[leader.field]?.id ?? ''} onChange={(e) => void patch({ [leader.patch]: e.target.value || null })}>
                <option value="">No one yet</option>
                {leaders
                  .filter((l) => l.group === group)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </div>
          ) : null}
          {c.stage === 'schedule' ? <SavedInput key={`a:${c.appointmentAt}`} id={`${id}-when`} label="Appointment" placeholder="Wed 7:00 pm" maxLength={100} value={c.appointmentAt} onSave={(v) => patch({ appointmentAt: v })} /> : null}
          {c.stage === 'ready' || c.stage === 'record' ? (
            <div className="field">
              <label htmlFor={`${id}-announce`}>Announce on</label>
              <input id={`${id}-announce`} type="date" className="input" value={c.announceOn} onChange={(e) => void patch({ announceOn: e.target.value })} />
            </div>
          ) : null}
          <div className="bd-wide">
            <SavedInput key={`n:${c.note}`} id={`${id}-note`} label="Note" maxLength={2000} value={c.note} onSave={(v) => patch({ note: v })} />
          </div>
        </div>
      ) : null}

      {editable ? (
        confirming ? (
          <div className="notice warn bd-confirm" role="group" aria-label={`Cancel ${what}`}>
            <span>
              Cancel {what}? {c.kind === 'call' ? `${c.callingTitle} goes back to Open callings.` : 'They keep serving.'}
            </span>
            <div className="row wrap">
              <button type="button" ref={keepButton} className="btn" onClick={() => setConfirming(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={async () => {
                  await act(() => api('POST', `changes/${encodeURIComponent(c.id)}/cancel`), `Cancelled ${what}.`);
                  setConfirming(false);
                }}
              >
                Yes, cancel it
              </button>
            </div>
          </div>
        ) : (
          <button type="button" ref={cancelButton} className="btn bare danger bd-cancel" onClick={() => setConfirming(true)}>
            Cancel this change
          </button>
        )
      ) : null}
    </div>
  );
}

/** Put on hold, or take off hold. Both need a note, which goes in the history. */
function HoldControl({ change: c, what }: { change: BoardChange; what: string }) {
  const { act } = useBoard();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    setNote('');
    requestAnimationFrame(() => toggle.current?.focus());
  };
  const label = c.onHold ? 'What changed?' : 'Why is this on hold?';
  if (!open) {
    return (
      <button type="button" ref={toggle} className="btn block bd-wrap" onClick={() => setOpen(true)}>
        {c.onHold ? 'Take off hold' : 'Put on hold'}
      </button>
    );
  }
  return (
    <form
      className="stack bd-hold-form"
      aria-label={c.onHold ? `Take ${what} off hold` : `Put ${what} on hold`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!note.trim() || busy) return;
        setBusy(true);
        const ok = await act(() => api('POST', c.onHold ? 'changes/unhold' : 'changes/hold', { changeIds: [c.id], note: note.trim() }), c.onHold ? 'Taken off hold.' : 'Put on hold.');
        setBusy(false);
        if (ok) close();
      }}
    >
      <div className="field">
        <label htmlFor={`${id}-hold`}>{label}</label>
        <input id={`${id}-hold`} ref={field} className="input" required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="row wrap">
        <button type="button" className="btn" onClick={close}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!note.trim() || busy}>
          {c.onHold ? 'Take off hold' : 'Put on hold'}
        </button>
      </div>
    </form>
  );
}

/** A text field that saves when you leave it or press Enter. */
function SavedInput({ id, label, value, onSave, placeholder, maxLength }: { id: string; label: string; value: string; onSave: (value: string) => void; placeholder?: string; maxLength?: number }) {
  const [text, setText] = useState(value);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        value={text}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== value && onSave(text.trim())}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </div>
  );
}
