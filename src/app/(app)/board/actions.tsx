'use client';
// One place for everything the board can do. Dragging, the next-step button, the hold button
// and the card panel all end up here, so each refusal is handled the same way.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Stage } from '@/domain/types';
import { ApiError, api, useBoard, useToast, type BoardChange } from '../../ui/api';
import { HoldDialog } from './HoldDialog';
import { describe, needsGroup, stageName, type LeaderGroup } from './model';
import { PersonRecord } from './PersonRecord';
import { ResponseDialog, type ResponsePreset } from './ResponseDialog';
import { WhoDialog } from './WhoDialog';

interface PendingMove {
  changeId: string;
  /** absent when the change goes to its next stage */
  stage?: Stage;
  group: LeaderGroup;
  askAppointment: boolean;
  message: string;
}

interface Actions {
  /** the change whose card panel is open */
  panel: string | null;
  openPanel: (changeId: string) => void;
  closePanel: () => void;
  /** true while a dialog is open above the panel */
  dialogOpen: boolean;
  move: (change: BoardChange, stage: Stage) => Promise<void>;
  advance: (change: BoardChange) => Promise<void>;
  respond: (change: BoardChange, preset?: ResponsePreset) => void;
  /** Opens the dialog to put a change on hold, or to take it off hold. */
  hold: (change: BoardChange) => void;
  openRecord: (personId: string) => void;
}

const noop = () => {};
const ActionsContext = createContext<Actions>({ panel: null, openPanel: noop, closePanel: noop, dialogOpen: false, move: async () => {}, advance: async () => {}, respond: noop, hold: noop, openRecord: noop });
export const useActions = () => useContext(ActionsContext);

const RESPONSE_STAGES: Stage[] = ['schedule', 'ready'];
const heldMessage = (c: BoardChange) => `${describe(c)} is on hold. Take it off hold first.`;

export function BoardActions({ children }: { children: ReactNode }) {
  const { board, act } = useBoard();
  const toast = useToast();
  const [panel, setPanel] = useState<string | null>(null);
  const [who, setWho] = useState<PendingMove | null>(null);
  const [response, setResponse] = useState<{ changeId: string; preset?: ResponsePreset } | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const [recordOf, setRecordOf] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const beforeDialog = useRef<HTMLElement | null>(null);
  /** Remembers where the keyboard was when a dialog opens, so it can go back there. */
  const remember = useCallback(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el !== document.body && !el.closest('.dialog')) beforeDialog.current = el;
  }, []);

  const openPanel = useCallback((changeId: string) => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.sidepanel')) opener.current = document.activeElement;
    setPanel(changeId);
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
    async (change: BoardChange, stage: Stage | undefined, extra: { leaderId?: string; appointmentAt?: string } = {}) => {
      const changeIds = [change.id];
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
        const target = stage ?? change.nextStage ?? undefined;
        remember();
        setWho({ changeId: change.id, stage, group: (target && needsGroup(target)) ?? 'calling', askAppointment: target === 'schedule', message: out.needs });
        return;
      }
      setWho(null);
      const to = stage ?? change.nextStage;
      if (ok) toast.say(to ? `Moved to ${stageName(to)}.` : 'Moved to the next step.');
    },
    [act, toast, remember],
  );

  const respond = useCallback(
    (change: BoardChange, preset?: ResponsePreset) => {
      if (change.status !== 'active') {
        toast.fail(new Error('That is no longer on the board.'));
        return;
      }
      if (change.onHold) {
        toast.fail(new Error(heldMessage(change)));
        return;
      }
      if (!RESPONSE_STAGES.includes(change.stage)) {
        toast.fail(new Error(`${change.personName} is in ${stageName(change.stage)}. A response is recorded after the appointment.`));
        return;
      }
      remember();
      setResponse({ changeId: change.id, preset });
    },
    [toast, remember],
  );

  const move = useCallback(
    async (change: BoardChange, stage: Stage) => {
      if (change.stage === stage) return;
      // A call leaves Schedule appointment by recording how the visit went.
      // A change on hold goes to the server as it is, which says why it cannot move.
      if (stage === 'ready' && !change.onHold && change.kind === 'call' && change.stage === 'schedule' && !change.response) {
        respond(change, 'accepted');
        return;
      }
      await send(change, stage);
    },
    [respond, send],
  );
  const advance = useCallback((change: BoardChange) => send(change, undefined), [send]);
  const hold = useCallback(
    (change: BoardChange) => {
      remember();
      setHolding(change.id);
    },
    [remember],
  );

  const find = (id: string | null | undefined) => (id && board ? board.changes.find((c) => c.id === id && c.status === 'active') : undefined);
  const responseChange = find(response?.changeId);
  const holdChange = find(holding);
  const openRecord = useCallback(
    (personId: string) => {
      remember();
      setRecordOf(personId);
    },
    [remember],
  );
  const dialogOpen = !!who || !!responseChange || !!holdChange || !!recordOf;
  // When the last dialog closes, the keyboard goes back to where it was, or into the open panel.
  useEffect(() => {
    if (dialogOpen) return;
    const el = beforeDialog.current;
    beforeDialog.current = null;
    if (el?.isConnected) el.focus();
    else if (el) document.querySelector<HTMLElement>('.sidepanel button')?.focus();
  }, [dialogOpen]);
  const value = useMemo<Actions>(
    () => ({ panel, openPanel, closePanel, dialogOpen, move, advance, respond, hold, openRecord }),
    [panel, openPanel, closePanel, dialogOpen, move, advance, respond, hold, openRecord],
  );

  return (
    <ActionsContext.Provider value={value}>
      {children}
      {recordOf ? <PersonRecord personId={recordOf} onClose={() => setRecordOf(null)} /> : null}
      {board && responseChange ? <ResponseDialog board={board} changes={[responseChange]} preset={response?.preset} onClose={() => setResponse(null)} /> : null}
      {holdChange ? <HoldDialog change={holdChange} onClose={() => setHolding(null)} /> : null}
      {who && board ? (
        <WhoDialog
          leaders={board.leaders.filter((l) => l.group === who.group)}
          group={who.group}
          message={who.message}
          askAppointment={who.askAppointment}
          onClose={() => setWho(null)}
          onChoose={async (leaderId, appointmentAt) => {
            const change = board.changes.find((c) => c.id === who.changeId);
            if (change) await send(change, who.stage, { leaderId, ...(who.askAppointment && appointmentAt ? { appointmentAt } : {}) });
          }}
        />
      ) : null}
    </ActionsContext.Provider>
  );
}
