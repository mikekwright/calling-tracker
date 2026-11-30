// Wording and small rules shared by the Start screen, the pickers and the propose dialog.
// The server decides what is allowed; these only keep people from walking into a refusal.
import { useEffect, useRef } from 'react';
import type { Seat } from '@/domain/types';
import type { Board, BoardCalling, BoardOpening, BoardPerson } from '../../ui/api';

export type Holder = BoardCalling['holders'][number];
export type OpeningProposal = BoardOpening['proposals'][number];
export type PersonCalling = BoardPerson['callings'][number];
export type PersonWithout = Board['peopleWithoutCalling'][number];
/** One line of `peopleWithoutCalling[].proposals`. */
export interface PersonProposal {
  proposalId: string;
  openingId: string;
  callingId: string;
  title: string;
  seat: Seat;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** "Open", "Filled · Pat Lund", "Shared · 5 serving". */
export function seatText(c: { seat: Seat; holders: Holder[] }): string {
  if (c.seat === 'filled') return `Filled · ${c.holders[0]?.name ?? 'someone'}`;
  if (c.seat === 'shared') return `Shared · ${c.holders.length} serving`;
  return 'Open';
}

export function ageText(from: Date | string, today: string): string {
  const days = Math.max(0, Math.floor((new Date(`${today}T23:59:59Z`).getTime() - new Date(from).getTime()) / 86_400_000));
  if (days < 1) return 'today';
  if (days < 7) return `${days} day${days === 1 ? '' : 's'}`;
  const weeks = Math.floor(days / 7);
  return `${weeks} week${weeks === 1 ? '' : 's'}`;
}

/** The mark on a row in Open callings. A calling waiting on its holder's release reads "Opens with …". */
export function openingSeat(o: BoardOpening, today: string): { seat: Seat; text: string } {
  if (o.opensWith) return { seat: 'open', text: `Opens with ${o.opensWith}` };
  if (o.seat === 'open') return { seat: 'open', text: `Open · ${ageText(o.createdAt, today)}` };
  return { seat: o.seat, text: seatText(o) };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2024-03-10" becomes "Mar 2024". */
export function monthYear(day: string | null): string | null {
  const m = day ? /^(\d{4})-(\d{2})/.exec(day) : null;
  return m ? `${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}`.trim() : null;
}
export const sinceText = (day: string | null) => (monthYear(day) ? `Serving since ${monthYear(day)}` : 'Serving now');

export const matches = (query: string, ...fields: (string | undefined)[]) => {
  const q = query.trim().toLowerCase();
  return !q || fields.some((f) => f?.toLowerCase().includes(q));
};

/** Why this person cannot be proposed for the calling, or null when they can. */
export function personBlock(board: Board, callingId: string, person: { id: string }): string | null {
  const calling = board.callings.find((c) => c.id === callingId);
  if (calling?.holders.some((h) => h.personId === person.id)) return 'Serving in this now';
  if (board.changes.some((c) => c.kind === 'call' && c.status === 'active' && c.callingId === callingId && c.personId === person.id)) return 'Already being called to this';
  for (const o of board.openings) {
    if (o.callingId !== callingId) continue;
    const p = o.proposals.find((x) => x.personId === person.id);
    if (p?.status === 'declined') return `Declined · ${p.declineReason || 'no reason recorded'}`;
    if (p?.status === 'proposed') return 'Already a candidate';
  }
  return null;
}

/** Why nobody can be proposed for this calling right now, or null. */
export function callingBusy(board: Board, calling: BoardCalling): string | null {
  if (calling.multiple || board.openings.some((o) => o.callingId === calling.id)) return null;
  const incoming = board.changes.find((c) => c.kind === 'call' && c.status === 'active' && c.callingId === calling.id);
  return incoming ? `${incoming.personName} is being called to this` : null;
}

/** Puts keyboard focus back where it was when a dialog closes. */
export function useReturnFocus() {
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
}

/**
 * Moves focus to a field once its dialog has opened (the dialog takes focus first, so a plain
 * autoFocus is lost). 'pointer' skips touch screens, where focusing a search box would raise
 * the keyboard over the list it searches.
 */
export function useFocusOnOpen<T extends HTMLElement>(when: 'always' | 'pointer' | 'never' = 'always') {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (when === 'never' || (when === 'pointer' && !window.matchMedia('(hover: hover) and (pointer: fine)').matches)) return;
    const frame = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [when]);
  return ref;
}
