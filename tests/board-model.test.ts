// The board screen's shape, built from the real read model: one card per change, a call lane
// and a release lane, the next-step button, and the organization colours of the card headers.
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/adapter';
import { getBoard } from '@/domain/board';
import { seed } from '@/domain/seed';
import { ORG_PALETTE, cardTitle, cardsIn, laneHas, nextStep, orgColour, orgColours, stageOptions, IN_PROGRESS, LANES } from '@/app/(app)/board/model';
import { freshDb } from './helpers';

const NOW = new Date('2026-11-30T12:00:00Z');
let db: Db;
let board: Awaited<ReturnType<typeof getBoard>>;

beforeEach(async () => {
  db = await freshDb();
  await seed(db, NOW);
  board = await getBoard({ db, actor: 'Test', now: NOW });
});

/** WCAG relative luminance contrast between two #rrggbb colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

describe('board model', () => {
  it('puts every change on the board in exactly one cell of its own lane', () => {
    const shown = board.changes.filter((c) => c.status === 'active' || c.status === 'done');
    const stages = [...IN_PROGRESS.map((c) => c.stage), 'complete' as const];
    const placed = LANES.flatMap((lane) => stages.flatMap((s) => cardsIn(board.changes, lane.id, s).map((c) => ({ c, lane: lane.id }))));
    expect(placed.length).toBe(shown.length);
    expect(new Set(placed.map((p) => p.c.id)).size).toBe(shown.length);
    for (const p of placed) expect(p.c.kind).toBe(p.lane);
  });

  it('gives releases no set-apart cell and no set-apart option', () => {
    expect(laneHas('release', 'set_apart')).toBe(false);
    expect(laneHas('call', 'set_apart')).toBe(true);
    expect(stageOptions('release').map((o) => o.stage)).not.toContain('set_apart');
    expect(cardsIn(board.changes, 'release', 'set_apart')).toEqual([]);
  });

  it('titles release cards as releases', () => {
    const release = board.changes.find((c) => c.kind === 'release')!;
    const call = board.changes.find((c) => c.kind === 'call')!;
    expect(cardTitle(release)).toBe(`Release: ${release.callingTitle}`);
    expect(cardTitle(call)).toBe(call.callingTitle);
  });

  it('offers the next step, a response in Schedule appointment, and nothing on hold or complete', () => {
    for (const c of board.changes) {
      const step = nextStep(c);
      if (c.onHold || c.stage === 'complete' || c.status !== 'active') expect(step).toBeNull();
      else if (c.stage === 'schedule') expect(step).toEqual({ kind: 'response', label: 'Record response' });
      else expect(step?.kind).toBe('advance');
    }
    const held = board.changes.find((c) => c.onHold);
    expect(held).toBeTruthy();
    expect(nextStep(held!)).toBeNull();
  });

  it('colours each organization from the palette, with white names readable on every colour', () => {
    const colours = orgColours(board);
    expect(colours.size).toBe(board.organizations.length);
    for (const c of board.changes) expect(ORG_PALETTE).toContain(orgColour(colours, c.organization));
    const used = board.organizations.slice(0, ORG_PALETTE.length).map((o) => colours.get(o.name));
    expect(new Set(used).size).toBe(used.length);
    for (const hex of ORG_PALETTE) expect(contrast(hex, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
