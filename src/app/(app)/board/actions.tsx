'use client';
// One place for everything the board can do. Dragging, the next-step button and the
// "Move to" controls all end up here, so each refusal is handled the same way.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Stage } from '@/domain/types';
import { ApiError, api, useBoard, useToast, type BoardChange } from '../../ui/api';
import { needsGroup, stageName, type CardData, type LeaderGroup, type PanelTarget } from './model';
import { PersonRecord } from './PersonRecord';
import { ResponseDialog, type ResponsePreset } from './ResponseDialog';
import { WhoDialog } from './WhoDialog';

interface PendingMove {
  changeIds: string[];
  /** absent when each change goes to its own next stage */
  stage?: Stage;
  group: LeaderGroup;
  askAppointment: boolean;
  message: string;
}

interface Actions {
  panel: PanelTarget | null;
  openPanel: (target: PanelTarget) => void;
  closePanel: () => void;
  /** true while a dialog is open above the panel */
  dialogOpen: boolean;
  move: (changes: BoardChange[], stage: Stage) => Promise<void>;
  advance: (changes: BoardChange[]) => Promise<void>;
  respond: (changes: BoardChange[], preset?: ResponsePreset, card?: CardData) => void;
  openRecord: (personId: string) => void;
}

const noop = () => {};
const ActionsContext = createContext<Actions>({ panel: null, openPanel: noop, closePanel: noop, dialogOpen: false, move: async () => {}, advance: async () => {}, respond: noop, openRecord: noop });
export const useActions = () => useContext(ActionsContext);

const RESPONSE_STAGES: Stage[] = ['schedule', 'ready'];
const heldMessage = (c: BoardChange) => `${c.personName}'s ${c.kind === 'call' ? 'call as' : 'release as'} ${c.callingTitle} is on hold. Take it off hold first.`;

export function BoardActions({ children }: { children: ReactNode }) {
  const { board, act } = useBoard();
  const toast = useToast();
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [who, setWho] = useState<PendingMove | null>(null);
  const [response, setResponse] = useState<{ changeIds: string[]; preset?: ResponsePreset } | null>(null);
  const [recordOf, setRecordOf] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const beforeDialog = useRef<HTMLElement | null>(null);
  /** Remembers where the keyboard was when a dialog opens, so it can go back there. */
  const remember = useCallback(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el !== document.body && !el.closest('.dialog')) beforeDialog.current = el;
  }, []);

  const openPanel = useCallback((target: PanelTarget) => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.sidepanel')) opener.current = document.activeElement;
    setPanel(target);
  }, []);
  const closePanel = useCallback(() => {
    setPanel(null);
    // Put the keyboard back where it was.
    const el = opener.current;
    opener.current = null;
    if (el?.isConnected) el.focus();
  }, []);

  /** Sends a move. When the server asks who is responsible, the "Who?" dialog opens and the move is tried again. */
  const send = useCallback(
    async (changes: BoardChange[], stage: Stage | undefined, extra: { leaderId?: string; appointmentAt?: string } = {}) => {
      if (!changes.length) return;
      const changeIds = changes.map((c) => c.id);
      const out: { needs: string | null } = { needs: null };
      const ok = await act(async () => {
        try {
          return await api<{ warnings: string[] }>('POST', stage ? 'changes/move' : 'changes/advance', { changeIds, ...(stage ? { stage } : {}), ...extra });
        } catch (err) {
          if (err instanceof ApiError && err.code === 'NEEDS_ASSIGNEE') {
            out.needs = err.message;
            return undefined;
          }
          throw err;
        }
      });
      if (out.needs) {
        const targets = stage ? [stage] : changes.map((c) => c.nextStage).filter((s): s is Stage => !!s);
        const target = targets.find((s) => needsGroup(s)) ?? targets[0];
        remember();
        setWho({ changeIds, stage, group: (target && needsGroup(target)) ?? 'calling', askAppointment: target === 'schedule', message: out.needs });
        return;
      }
      setWho(null);
      if (ok) toast.say(stage ? `Moved to ${stageName(stage)}.` : 'Moved to the next step.');
    },
    [act, toast, remember],
  );

  const respond = useCallback(
    (changes: BoardChange[], preset?: ResponsePreset, card?: CardData) => {
      const active = changes.filter((c) => c.status === 'active');
      let list = active.filter((c) => !c.onHold);
      const held = active.find((c) => c.onHold);
      if (!list.length && held) {
        toast.fail(new Error(heldMessage(held)));
        return;
      }
      const early = list.find((c) => !RESPONSE_STAGES.includes(c.stage));
      if (!list.length || early) {
        toast.fail(new Error(early ? `${early.personName} is in ${stageName(early.stage)}. A response is recorded after the appointment.` : 'That is no longer on the board.'));
        return;
      }
      // A response belongs to one person. A calling's card can hold two (one in, one out).
      if (new Set(list.map((c) => c.personId)).size > 1) {
        const called = [...new Set(list.filter((c) => c.kind === 'call').map((c) => c.personId))];
        if (called.length === 1) list = list.filter((c) => c.personId === called[0]);
        else {
          if (card) openPanel({ view: card.view, entityId: card.entityId });
          toast.say('More than one person is on this card. Record each response on its own.');
          return;
        }
      }
      if (preset === 'declined' && !list.some((c) => c.kind === 'call')) {
        toast.fail(new Error('Only a call can be declined.'));
        return;
      }
      remember();
      setResponse({ changeIds: list.map((c) => c.id), preset });
    },
    [openPanel, toast, remember],
  );

  const move = useCallback(
    async (changes: BoardChange[], stage: Stage) => {
      const moving = changes.filter((c) => c.stage !== stage);
      // A call leaves Schedule appointment by recording how the visit went.
      // A change on hold goes to the server as it is, which says why it cannot move.
      if (stage === 'ready' && !moving.some((c) => c.onHold) && moving.some((c) => c.kind === 'call' && c.stage === 'schedule' && !c.response)) {
        respond(moving.filter((c) => c.stage === 'schedule'), 'accepted');
        return;
      }
      await send(moving, stage);
    },
    [respond, send],
  );
  const advance = useCallback((changes: BoardChange[]) => send(changes, undefined), [send]);

  const responseChanges = response && board ? board.changes.filter((c) => response.changeIds.includes(c.id) && c.status === 'active') : [];
  const openRecord = useCallback(
    (personId: string) => {
      remember();
      setRecordOf(personId);
    },
    [remember],
  );
  const dialogOpen = !!who || (!!response && responseChanges.length > 0) || !!recordOf;
  // When the last dialog closes, the keyboard goes back to where it was, or into the open panel.
  useEffect(() => {
    if (dialogOpen) return;
    const el = beforeDialog.current;
    beforeDialog.current = null;
    if (el?.isConnected) el.focus();
    else if (el) document.querySelector<HTMLElement>('.sidepanel button')?.focus();
  }, [dialogOpen]);
  const value = useMemo<Actions>(
    () => ({ panel, openPanel, closePanel, dialogOpen, move, advance, respond, openRecord }),
    [panel, openPanel, closePanel, dialogOpen, move, advance, respond, openRecord],
  );

  return (
    <ActionsContext.Provider value={value}>
      {children}
      {recordOf ? <PersonRecord personId={recordOf} onClose={() => setRecordOf(null)} /> : null}
      {response && board && responseChanges.length ? <ResponseDialog board={board} changes={responseChanges} preset={response.preset} onClose={() => setResponse(null)} /> : null}
      {who && board ? (
        <WhoDialog
          leaders={board.leaders.filter((l) => l.group === who.group)}
          group={who.group}
          message={who.message}
          askAppointment={who.askAppointment}
          onClose={() => setWho(null)}
          onChoose={(leaderId, appointmentAt) =>
            send(
              board.changes.filter((c) => who.changeIds.includes(c.id)),
              who.stage,
              { leaderId, ...(who.askAppointment && appointmentAt ? { appointmentAt } : {}) },
            )
          }
        />
      ) : null}
    </ActionsContext.Provider>
  );
}
