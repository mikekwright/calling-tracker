'use client';
// The ward's list of callings: the one place a calling is made, edited or removed; the board
// only picks from it. By organization, each with who serves in it now and where it stands:
// in Proposals, on the board, or dismissed from Proposals for now (and brought back from here).
// Removed callings show on request, so they can be brought back.
import { useMemo, useState, type FormEvent } from 'react';
import { STAGE_NAMES } from '@/domain/stages';
import { AddCallingDialog } from '../../ui/AddCallingDialog';
import { api } from '../../ui/api';
import { Badge, Dialog, Icon } from '../../ui/components';
import { SearchBox, matches, useFocusOnOpen, useReturnFocus } from './helpers';
import { RemoveCallingDialog } from '../../ui/RemoveCallingDialog';
import { NameDialog } from './NameDialog';
import s from './directory.module.css';
import type { DirCalling, Directory, TabProps } from './types';

type Open = { kind: 'organization' } | { kind: 'calling'; organizationId?: string } | { kind: 'edit'; calling: DirCalling } | { kind: 'remove'; calling: DirCalling } | null;

export function CallingsTab({ dir, change, canEdit, isAdmin }: TabProps) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [dismissedOnly, setDismissedOnly] = useState(false);
  const close = () => setOpen(null);
  const removedCount = dir.callings.filter((c) => !c.active).length;
  const dismissedOf = useMemo(() => new Map(dir.vacant.map((v) => [v.callingId, v])), [dir.vacant]);
  const inProposals = useMemo(() => new Set(dir.open.map((o) => o.callingId)), [dir.open]);
  const boardOf = useMemo(() => {
    const out = new Map<string, Directory['onBoard']>();
    for (const b of dir.onBoard) out.set(b.callingId, [...(out.get(b.callingId) ?? []), b]);
    return out;
  }, [dir.onBoard]);
  const shownDismissed = dismissedOnly && dir.vacant.length > 0;

  const servingIn = useMemo(() => {
    const name = new Map(dir.people.map((p) => [p.id, p.name]));
    const out = new Map<string, string[]>();
    for (const a of dir.assignments) out.set(a.callingId, [...(out.get(a.callingId) ?? []), name.get(a.personId) ?? 'Someone']);
    return out;
  }, [dir]);
  const groups = dir.organizations
    .map((o) => ({ ...o, callings: dir.callings.filter(
        (c) => c.organizationId === o.id && (shownDismissed ? dismissedOf.has(c.id) : c.active || showRemoved) && matches(q, c.title, o.name, ...(servingIn.get(c.id) ?? [])),
      ),
    }))
    .filter((o) => o.callings.length || (!q.trim() && !shownDismissed));

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className={s.toolbar}>
        <div className={`grow ${s.searchCap}`}>
          <SearchBox label="Search callings" value={q} onChange={setQ} />
        </div>
        {isAdmin ? (
          <>
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'organization' })}>
              <Icon name="plus" /> Add organization
            </button>
            <button type="button" className="btn primary" onClick={() => setOpen({ kind: 'calling' })}>
              <Icon name="plus" /> Add a calling
            </button>
          </>
        ) : null}
        {dir.vacant.length ? (
          <button type="button" className="btn" aria-pressed={shownDismissed} onClick={() => setDismissedOnly((v) => !v)}>
            {shownDismissed ? 'Show all callings' : `Dismissed only · ${dir.vacant.length}`}
          </button>
        ) : null}
        {removedCount && !shownDismissed ? (
          <button type="button" className="btn" aria-pressed={showRemoved} onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? 'Hide removed' : `Show removed · ${removedCount}`}
          </button>
        ) : null}
      </div>
      {shownDismissed ? <p className="sub">Callings dismissed from Proposals for now. Bring one back when it is time to fill it.</p> : null}
      {groups.length === 0 ? <div className="empty">{q.trim() ? `No calling matches “${q}”.` : 'No organizations yet. Add one, or import a ward file.'}</div> : null}
      <div className={s.cards}>
        {groups.map((o) => (
          <section key={o.id} className="panel" aria-labelledby={`org-${o.id}`}>
            <div className={s.panelHead}>
              <h3 id={`org-${o.id}`}>
                {o.name} <span className={`count ${s.count}`}>{o.callings.length}</span>
              </h3>
              {isAdmin ? (
                <button type="button" className="btn icon bare" aria-label={`Add a calling to ${o.name}`} title="Add a calling here" onClick={() => setOpen({ kind: 'calling', organizationId: o.id })}>
                  <Icon name="plus" />
                </button>
              ) : null}
            </div>
            {o.callings.length === 0 ? <p className="sub">No callings yet.</p> : null}
            <ul className={s.plain}>
              {o.callings.map((c) => {
                const serving = servingIn.get(c.id) ?? [];
                const dismissed = c.active ? dismissedOf.get(c.id) : undefined;
                const board = boardOf.get(c.id) ?? [];
                return (
                  <li key={c.id} className={`${s.item} ${s.itemRow} ${s.callingRow} ${c.active ? '' : s.inactive}`}>
                    <span className={s.rowText}>
                      <span className={s.rowTitle}>{c.title}</span>
                      <span className="sub">{serving.length ? serving.join(', ') : 'No one serving'}</span>
                      <span className="row wrap" style={{ gap: 6, paddingTop: 3 }}>
                        {c.multiple ? <Badge icon="people">Shared</Badge> : <Badge icon="person">Distinct</Badge>}
                        {!c.active ? <Badge>Removed</Badge> : null}
                        {c.active && inProposals.has(c.id) ? <Badge>In Proposals</Badge> : null}
                        {c.active && dismissed ? <Badge icon="clock">Dismissed</Badge> : null}
                        {c.active
                          ? board.map((b, i) => (
                              <Badge key={i} icon={b.kind === 'call' ? 'call' : 'release'}>
                                On the board: {b.name}’s {b.kind === 'call' ? 'call' : 'release'} · {STAGE_NAMES[b.stage]}
                              </Badge>
                            ))
                          : null}
                      </span>
                    </span>
                    {!c.active && !isAdmin ? null : c.active ? (
                      <span className={s.rowActions}>
                        {canEdit && dismissed ? (
                          <button type="button" className="btn" onClick={() => change(() => api('POST', `openings/${encodeURIComponent(dismissed.openingId)}/restore`), `${c.title} is back in Proposals.`)}>
                            Bring back to proposals<span className="visually-hidden"> {c.title}</span>
                          </button>
                        ) : null}
                        {isAdmin ? (
                          <>
                            <button type="button" className="btn" onClick={() => setOpen({ kind: 'edit', calling: c })}>
                              Edit<span className="visually-hidden"> {c.title}</span>
                            </button>
                            <button type="button" className="btn danger" onClick={() => setOpen({ kind: 'remove', calling: c })}>
                              Remove<span className="visually-hidden"> {c.title}</span>
                            </button>
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <button type="button" className="btn" onClick={() => change(() => api('POST', `callings/${encodeURIComponent(c.id)}/restore`), serving.length ? `${c.title} is back.` : `${c.title} is back, and in Proposals.`)}>
                        Bring back<span className="visually-hidden"> {c.title}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {open?.kind === 'organization' ? (
        <NameDialog title="Add organization" label="Name" action="Add organization" onClose={close} onSave={(name) => change(() => api('POST', 'organizations', { name }), `${name} was added.`)}>
          <p className="sub">An organization is the heading its callings are listed under, such as Primary or Sunday School.</p>
        </NameDialog>
      ) : null}
      {open?.kind === 'calling' ? <AddCallingDialog organizationId={open.organizationId} onClose={close} offerListOnly /> : null}
      {open?.kind === 'remove' ? <RemoveCallingDialog calling={open.calling} onClose={close} run={change} /> : null}
      {open?.kind === 'edit' ? <CallingDialog calling={open.calling} serving={servingIn.get(open.calling.id)?.length ?? 0} onClose={close} change={change} /> : null}
    </div>
  );
}

interface CallingDialogProps extends Pick<TabProps, 'change'> {
  calling: DirCalling;
  /** How many people serve in it now. */
  serving?: number;
  onClose: () => void;
}

/** Editing a calling's title and whether it is distinct (one person at a time). Adding is AddCallingDialog; removing has its own button. */
function CallingDialog({ calling, serving = 0, change, onClose }: CallingDialogProps) {
  const [title, setTitle] = useState(calling.title);
  const [multiple, setMultiple] = useState(calling.multiple);
  const [busy, setBusy] = useState(false);
  const first = useFocusOnOpen<HTMLInputElement>();
  useReturnFocus();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name) return;
    setBusy(true);
    const ok = await change(() => api('PATCH', `callings/${encodeURIComponent(calling.id)}`, { title: name, multiple }), `${name} was saved.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title="Edit calling"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="calling-dialog" className="btn primary" disabled={busy || !title.trim()}>
            Save changes
          </button>
        </>
      }
    >
      <form id="calling-dialog" className="stack" style={{ gap: 12 }} onSubmit={submit}>
        <p className="sub">
          In {calling.organization}
          {serving ? ` · ${serving} serving now` : ''}
        </p>
        <div className="field">
          <label htmlFor="calling-title">Title</label>
          <input id="calling-title" ref={first} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoComplete="off" required />
        </div>
        <label className="check">
          <input type="checkbox" checked={!multiple} onChange={(e) => setMultiple(!e.target.checked)} />
          <span>
            Distinct (only one person at a time)
            <span className="sub"> · untick for callings several people share, such as teachers or ward missionaries</span>
          </span>
        </label>
      </form>
    </Dialog>
  );
}
