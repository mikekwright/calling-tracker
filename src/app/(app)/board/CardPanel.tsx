'use client';
// The card panel: one change. Its stage, who is responsible and the dates, hold, the next step,
// the person's record, cancel, and the change's history.
import { useEffect, useId, useRef, useState } from 'react';
import type { Stage } from '@/domain/types';
import { api, useBoard, type BoardChange, type Leader } from '../../ui/api';
import { Badge, Icon, SidePanel, plural } from '../../ui/components';
import { useActions } from './actions';
import { History } from './PersonRecord';
import { LEADER_FIELD, cardTitle, dayLabel, describe, nextStep, stageName, stageOptions } from './model';

export function CardPanel() {
  const { board, readOnly } = useBoard();
  const { panel, closePanel, dialogOpen, move, advance, respond, hold, openRecord } = useActions();
  const body = useRef<HTMLDivElement>(null);
  const change = board && panel ? board.changes.find((c) => c.id === panel && (c.status === 'active' || c.status === 'done')) : undefined;
  const version = board?.version;
  const [history, setHistory] = useState<{ id: number; at: string; actor: string; summary: string }[] | null>(null);

  useEffect(() => {
    if (panel) body.current?.closest('.sidepanel')?.querySelector<HTMLElement>('button')?.focus();
  }, [panel]);
  // The change has left the board (cancelled, declined or archived): close.
  useEffect(() => {
    if (panel && board && !change) closePanel();
  }, [panel, board, change, closePanel]);
  useEffect(() => {
    if (!panel) return;
    let stop = false;
    setHistory(null);
    api<{ id: number; at: string; actor: string; summary: string }[]>('GET', `history?changeIds=${encodeURIComponent(panel)}`)
      .then((h) => !stop && setHistory(h))
      .catch(() => !stop && setHistory([]));
    return () => {
      stop = true;
    };
  }, [panel, version]);

  if (!board || !change) return null;
  const c = change;
  const active = c.status === 'active';
  const step = readOnly ? null : nextStep(c);

  return (
    <SidePanel title={c.personName} subtitle={`${cardTitle(c)} · ${c.organization} · ${stageName(c.stage)}`} onClose={dialogOpen ? () => {} : closePanel}>
      <div ref={body} className="stack" style={{ gap: 12 }}>
        {c.onHold ? (
          <div className="bd-hold panel-hold">
            <strong>On hold</strong>
            <span>{c.holdNote}</span>
          </div>
        ) : null}
        <Details change={c} leaders={board.leaders} readOnly={readOnly} onMove={(stage) => void move(c, stage)} />
      </div>

      {readOnly || !active ? null : (
        <div className="stack">
          {c.onHold ? (
            <button type="button" className="btn primary block" onClick={() => hold(c)}>
              Take off hold
            </button>
          ) : (
            <>
              {step ? (
                <button type="button" className="btn primary block bd-wrap" onClick={() => (step.kind === 'response' ? respond(c) : void advance(c))}>
                  <span>{step.label}</span>
                  <Icon name="right" />
                </button>
              ) : null}
              {c.stage === 'ready' ? (
                <button type="button" className="btn block" onClick={() => respond(c)}>
                  Change the response
                </button>
              ) : null}
              {c.stage !== 'complete' ? (
                <button type="button" className="btn block" onClick={() => hold(c)}>
                  Put on hold
                </button>
              ) : null}
            </>
          )}
        </div>
      )}

      <button type="button" className="btn soft block bd-wrap" onClick={() => openRecord(c.personId)}>
        <Icon name="person" />
        <span>{c.personName}&rsquo;s record</span>
      </button>

      <section className="stack" aria-label="History">
        <h3 className="label">History</h3>
        {history ? <History items={history} /> : <p className="sub">Loading…</p>}
      </section>

      {active && !readOnly && !c.onHold ? <CancelChange change={c} /> : null}
    </SidePanel>
  );
}

function Details({ change: c, leaders, readOnly, onMove }: { change: BoardChange; leaders: Leader[]; readOnly: boolean; onMove: (stage: Stage) => void }) {
  const { act } = useBoard();
  const id = useId();
  const active = c.status === 'active';
  // A change on hold cannot be changed until it is taken off hold.
  const editable = active && !readOnly && !c.onHold;
  const leader = LEADER_FIELD[c.stage];
  const options = stageOptions(c.kind);
  const patch = (body: Record<string, string | null>, done = 'Saved.') => act(() => api('PATCH', `changes/${encodeURIComponent(c.id)}`, body), done);

  return (
    <div className="bd-change">
      <div className="bd-stage-row">
        {editable ? (
          <>
            <label htmlFor={`${id}-stage`}>Stage</label>
            <select id={`${id}-stage`} className="input" value={c.stage} onChange={(e) => onMove(e.target.value as Stage)}>
              {options.map((o) => (
                <option key={o.stage} value={o.stage}>
                  {o.name}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <span>Stage</span>
            <span style={{ fontWeight: 400 }}>{stageName(c.stage)}</span>
          </>
        )}
      </div>

      <div className="row wrap">
        {c.needsAssignee ? <Badge warn>Needs assignee</Badge> : null}
        {c.response === 'thinking' ? <Badge>Thinking · {plural(c.daysInStage, 'day')}</Badge> : null}
        {c.response === 'accepted' && c.stage === 'ready' ? <Badge icon="check">Accepted</Badge> : null}
        {c.daysLeft !== null ? <Badge>{plural(c.daysLeft, 'day')} left on the board</Badge> : null}
        {!editable && leader && c[leader.field] ? <Badge icon="person">{c[leader.field]?.name}</Badge> : null}
        {!editable && c.stage === 'schedule' && c.appointmentAt ? <Badge icon="clock">{c.appointmentAt}</Badge> : null}
        {!editable && c.announceOn && active ? <Badge icon="clock">Announce {dayLabel(c.announceOn)}</Badge> : null}
      </div>
      {!editable && c.note ? <p className="sub">{c.note}</p> : null}

      {editable ? (
        <div className="bd-fields">
          {leader ? (
            <div className="field">
              <label htmlFor={`${id}-who`}>{leader.label}</label>
              <select id={`${id}-who`} className="input" value={c[leader.field]?.id ?? ''} onChange={(e) => void patch({ [leader.patch]: e.target.value || null })}>
                <option value="">No one yet</option>
                {leaders
                  .filter((l) => l.group === leader.group)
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
    </div>
  );
}

function CancelChange({ change: c }: { change: BoardChange }) {
  const { act } = useBoard();
  const [confirming, setConfirming] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const what = describe(c);
  // The keyboard follows the confirmation: onto "Keep it" when it opens, back to the button when it is kept.
  useEffect(() => {
    if (confirming) keepButton.current?.focus();
    else if (wasConfirming.current) cancelButton.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  if (confirming) {
    return (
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
    );
  }
  return (
    <button type="button" ref={cancelButton} className="btn bare danger bd-cancel" onClick={() => setConfirming(true)}>
      Cancel this change
    </button>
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
