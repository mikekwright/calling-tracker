'use client';
// Completed changes: the ones still on the board, and everything older, searchable.
import { useEffect, useId, useMemo, useState } from 'react';
import { api, useBoard, useToast, type BoardChange } from '../../ui/api';
import { Badge, Chip, plural } from '../../ui/components';
import { PersonRecord } from '../board/PersonRecord';
import { shortDate } from '../board/model';
import '../board/board.css';
import './archive.css';

interface ArchiveItem {
  id: string;
  kind: 'call' | 'release';
  completedAt: string;
  announceOn: string;
  personId: string;
  personName: string;
  callingTitle: string;
  organization: string;
}
type Kind = '' | 'call' | 'release';
const KINDS: { kind: Kind; label: string }[] = [
  { kind: '', label: 'All' },
  { kind: 'call', label: 'Calls' },
  { kind: 'release', label: 'Releases' },
];
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

/** One row per person per day, so a call and the releases that went with it read together. */
function groupByMonth(items: ArchiveItem[]) {
  const months: { name: string; rows: { key: string; date: string; personId: string; personName: string; items: ArchiveItem[] }[] }[] = [];
  for (const item of items) {
    const at = new Date(item.completedAt);
    const name = MONTH.format(at);
    let month = months[months.length - 1];
    if (!month || month.name !== name) months.push((month = { name, rows: [] }));
    const date = shortDate(at);
    let row = month.rows[month.rows.length - 1];
    if (!row || row.personId !== item.personId || row.date !== date) month.rows.push((row = { key: item.id, date, personId: item.personId, personName: item.personName, items: [] }));
    row.items.push(item);
  }
  for (const m of months) for (const r of m.rows) r.items.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'call' ? -1 : 1));
  return months;
}

export default function Page() {
  const { board, loading } = useBoard();
  const toast = useToast();
  const searchId = useId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>('');
  const [items, setItems] = useState<ArchiveItem[] | null>(null);
  const [recordOf, setRecordOf] = useState<string | null>(null);
  const version = board?.version;

  // Search a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    let stop = false;
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (kind) params.set('kind', kind);
    api<ArchiveItem[]>('GET', `archive${params.size ? `?${params}` : ''}`)
      .then((rows) => !stop && setItems(rows))
      .catch((err) => {
        if (stop) return;
        setItems([]);
        toast.fail(err);
      });
    return () => {
      stop = true;
    };
  }, [q, kind, version, toast]);

  const still = useMemo(() => {
    const people = new Map<string, { personId: string; name: string; changes: BoardChange[] }>();
    for (const c of board?.changes ?? []) {
      if (c.stage !== 'complete') continue;
      const p = people.get(c.personId) ?? { personId: c.personId, name: c.personName, changes: [] };
      p.changes.push(c);
      people.set(c.personId, p);
    }
    return [...people.values()];
  }, [board]);
  const months = useMemo(() => groupByMonth(items ?? []), [items]);
  const days = board?.completeDays ?? 7;

  return (
    <div className="ar-page">
      <section className="stack" aria-labelledby="ar-still">
        <div className="ar-head">
          <h2 id="ar-still">Still on the board</h2>
          <span className="sub">Shown for {plural(days, 'day')}</span>
        </div>
        {loading && !board ? (
          <div className="empty">Loading…</div>
        ) : still.length ? (
          <ul className="ar-still">
            {still.map((p) => {
              const left = Math.max(...p.changes.map((c) => c.daysLeft ?? 0));
              return (
                <li key={p.personId} className="card">
                  <button type="button" className="ar-person" onClick={() => setRecordOf(p.personId)}>
                    {p.name}
                  </button>
                  <div className="row wrap">
                    {p.changes.map((c) => (
                      <Chip key={c.id} kind={c.kind} word>
                        {c.callingTitle}
                      </Chip>
                    ))}
                  </div>
                  <div className="row">
                    <Badge>{left === 0 ? 'Last day' : `${plural(left, 'day')} left`}</Badge>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="empty">Nothing here</div>
        )}
      </section>

      <section className="stack" aria-labelledby="ar-archive">
        <div className="ar-head">
          <h2 id="ar-archive">Archive</h2>
          <span className="sub">Everything completed</span>
        </div>
        <div className="ar-filters">
          <div className="field ar-search">
            <label htmlFor={searchId}>Search the archive</label>
            <input id={searchId} type="search" className="input" placeholder="Person or calling" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="row" role="group" aria-label="Show">
            {KINDS.map((k) => (
              <button key={k.kind} type="button" className={`btn ar-kind ${kind === k.kind ? 'primary' : ''}`} aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}>
                {k.label}
              </button>
            ))}
          </div>
        </div>

        <div aria-live="polite" className="visually-hidden">
          {items ? plural(items.length, 'result') : ''}
        </div>
        {!items ? (
          <div className="empty">Loading…</div>
        ) : !items.length ? (
          <div className="empty">{q || kind ? 'Nothing in the archive matches that.' : 'Nothing has been completed yet.'}</div>
        ) : (
          <div className="panel ar-list">
            {months.map((m) => (
              <section key={m.name} aria-label={m.name}>
                <h3 className="label ar-month">{m.name}</h3>
                <ul>
                  {m.rows.map((r) => (
                    <li key={r.key} className="ar-row">
                      <span className="ar-date">{r.date}</span>
                      <button type="button" className="ar-person" onClick={() => setRecordOf(r.personId)}>
                        {r.personName}
                      </button>
                      <span className="ar-chips">
                        {r.items.map((i) => (
                          <Chip key={i.id} kind={i.kind} word>
                            {i.callingTitle}
                          </Chip>
                        ))}
                      </span>
                      <span className="sub ar-org">{[...new Set(r.items.map((i) => i.organization))].join(', ')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>

      {recordOf ? <PersonRecord personId={recordOf} onClose={() => setRecordOf(null)} /> : null}
    </div>
  );
}
