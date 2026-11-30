'use client';
// The two searchable lists used when proposing: callings (with who serves now) and people.
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { BoardCalling, BoardPerson } from '../../ui/api';
import { Icon, SeatMark } from '../../ui/components';
import { matches, seatText, useFocusOnOpen, type Holder } from './helpers';
import s from './start.module.css';

const holderNames = (holders: Holder[]) => holders.map((h) => (h.releasing ? `${h.name} (release on the board)` : h.name)).join(', ');

/**
 * A calling's seat mark that also tells who is serving: a pointer hovering it gets a
 * small list, and a tap, click or key press opens the same names in the page. Renders
 * two siblings (the mark, then the names), so the parent decides where each one sits.
 */
export function Serving({ calling }: { calling: Pick<BoardCalling, 'seat' | 'holders' | 'title'> }) {
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState<{ top: number; right: number } | null>(null);
  const id = useId();
  if (calling.seat === 'open' || !calling.holders.length) {
    return (
      <span className={s.seatStatic}>
        <SeatMark seat="open" />
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className={s.seatBtn}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${seatText(calling)}. ${open ? 'Hide' : 'Show'} who is serving as ${calling.title}`}
        onClick={() => {
          setOpen((v) => !v);
          setTip(null);
        }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse' || open || !window.matchMedia('(hover: hover)').matches) return;
          const r = e.currentTarget.getBoundingClientRect();
          setTip({ top: r.top + r.height / 2, right: Math.max(8, window.innerWidth - r.left + 8) });
        }}
        onPointerLeave={() => setTip(null)}
      >
        <SeatMark seat={calling.seat}>{seatText(calling)}</SeatMark>
      </button>
      {tip ? (
        <span className={s.tip} style={{ top: tip.top, right: tip.right }} aria-hidden>
          <span className={s.tipHead}>Serving now</span>
          {calling.holders.map((h) => (
            <span key={h.assignmentId}>{h.name}</span>
          ))}
        </span>
      ) : null}
      {open ? (
        <p id={id} className={`sub ${s.serving}`}>
          Serving now: {holderNames(calling.holders)}
        </p>
      ) : null}
    </>
  );
}

/** What the three seat marks mean. */
export function SeatLegend() {
  return (
    <ul className={s.legend} aria-label="What the marks mean">
      <li>
        <SeatMark seat="open" />
        <span className="sub">Nobody is serving.</span>
      </li>
      <li>
        <SeatMark seat="filled" />
        <span className="sub">That person would be released.</span>
      </li>
      <li>
        <SeatMark seat="shared" />
        <span className="sub">Others keep serving alongside.</span>
      </li>
    </ul>
  );
}

export function SearchBox({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const ref = useFocusOnOpen<HTMLInputElement>(autoFocus ? 'pointer' : 'never');
  return (
    <div className={s.search}>
      <Icon name="search" />
      <input ref={ref} className="input" type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

interface CallingPickerProps {
  callings: BoardCalling[];
  onPick: (calling: BoardCalling) => void;
  /** Calling ids listed first, under "In Open callings". */
  openIds?: string[];
  /** A reason this calling cannot be chosen, shown on its row. */
  blocked?: (calling: BoardCalling) => string | null;
  autoFocus?: boolean;
  /** Keeps the list to a fixed height with its own scrolling, for use inside a card. */
  contained?: boolean;
}

/** Callings grouped by organization, each with its seat mark; the mark opens who is serving. */
export function CallingPicker({ callings, onPick, openIds, blocked, autoFocus, contained }: CallingPickerProps) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const first = new Set(openIds ?? []);
    const out: { name: string; items: BoardCalling[] }[] = [];
    const shown = callings.filter((c) => matches(q, c.title, c.organization, ...c.holders.map((h) => h.name)));
    const open = shown.filter((c) => first.has(c.id));
    if (open.length) out.push({ name: 'In Open callings', items: open });
    for (const c of shown) {
      if (first.has(c.id)) continue;
      const last = out[out.length - 1];
      if (last && last.name === c.organization) last.items.push(c);
      else out.push({ name: c.organization, items: [c] });
    }
    return out;
  }, [callings, openIds, q]);

  return (
    <div className="stack" style={{ gap: 10 }}>
      <SearchBox label="Search callings" value={q} onChange={setQ} autoFocus={autoFocus} />
      <div className={`${s.pickList} ${contained ? s.contained : ''}`}>
        {groups.length === 0 ? <p className="empty">No calling matches “{q}”.</p> : null}
        {groups.map((g) => (
          <section key={g.name} aria-label={g.name}>
            <h4 className={`label ${s.groupHead}`}>{g.name}</h4>
            <ul className={s.rows}>
              {g.items.map((c) => {
                const why = blocked?.(c) ?? null;
                return (
                  <li key={c.id} className={s.callingRow}>
                    <button type="button" className={s.pick} onClick={() => onPick(c)} disabled={!!why}>
                      <span className={s.pickTitle}>{c.title}</span>
                      <span className="sub">{why ? `${c.organization} · ${why}` : c.organization}</span>
                    </button>
                    <Serving calling={c} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <SeatLegend />
    </div>
  );
}

interface PersonPickerProps {
  people: BoardPerson[];
  onPick: (person: BoardPerson) => void;
  /** A reason this person cannot be chosen (for example, they declined), shown on their row. */
  blocked?: (person: BoardPerson) => string | null;
  autoFocus?: boolean;
  empty?: ReactNode;
}

/** People with their current callings. Someone who cannot be chosen stays in the list, with the reason. */
export function PersonPicker({ people, onPick, blocked, autoFocus, empty }: PersonPickerProps) {
  const [q, setQ] = useState('');
  const shown = people.filter((p) => matches(q, p.name, ...p.callings.map((c) => c.title)));
  return (
    <div className="stack" style={{ gap: 10 }}>
      <SearchBox label="Search people" value={q} onChange={setQ} autoFocus={autoFocus} />
      <div className={s.pickList}>
        {shown.length === 0 ? <div className="empty">{q.trim() ? `No one matches “${q}”.` : (empty ?? 'There is no one to choose.')}</div> : null}
        <ul className={s.rows}>
          {shown.map((p) => {
            const why = blocked?.(p) ?? null;
            const declined = why?.startsWith('Declined');
            return (
              <li key={p.id} className={s.personRow}>
                <button type="button" className={s.pick} onClick={() => onPick(p)} disabled={!!why}>
                  <span className={`${s.pickTitle} ${declined ? s.struck : ''}`}>{p.name}</span>
                  <span className="sub">{why ?? (p.callings.length ? p.callings.map((c) => c.title).join(', ') : 'No calling')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
