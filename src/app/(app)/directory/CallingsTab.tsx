'use client';
// Callings by organization, who serves in each now, callings that were left vacant, and
// (on request) callings that were removed, so they can be brought back.
import { useMemo, useState, type FormEvent } from 'react';
import { AddCallingDialog } from '../../ui/AddCallingDialog';
import { api } from '../../ui/api';
import { Badge, Dialog, Icon } from '../../ui/components';
import { SearchBox, matches, useFocusOnOpen, useReturnFocus } from './helpers';
import { RemoveCallingDialog } from '../../ui/RemoveCallingDialog';
import { NameDialog } from './NameDialog';
import s from './directory.module.css';
import type { DirCalling, TabProps } from './types';

type Open = { kind: 'organization' } | { kind: 'calling'; organizationId?: string } | { kind: 'edit'; calling: DirCalling } | { kind: 'remove'; calling: DirCalling } | null;

export function CallingsTab({ dir, change, canEdit, isAdmin }: TabProps) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const close = () => setOpen(null);
  const removedCount = dir.callings.filter((c) => !c.active).length;

  const servingIn = useMemo(() => {
    const name = new Map(dir.people.map((p) => [p.id, p.name]));
    const out = new Map<string, string[]>();
    for (const a of dir.assignments) out.set(a.callingId, [...(out.get(a.callingId) ?? []), name.get(a.personId) ?? 'Someone']);
    return out;
  }, [dir]);
  const groups = dir.organizations
    .map((o) => ({ ...o, callings: dir.callings.filter((c) => c.organizationId === o.id && (c.active || showRemoved) && matches(q, c.title, o.name, ...(servingIn.get(c.id) ?? []))) }))
    .filter((o) => o.callings.length || !q.trim());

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
        {removedCount ? (
          <button type="button" className="btn" aria-pressed={showRemoved} onClick={() => setShowRemoved((v) => !v)}>
            {showRemoved ? 'Hide removed' : `Show removed · ${removedCount}`}
          </button>
        ) : null}
      </div>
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
                return (
                  <li key={c.id} className={`${s.item} ${s.itemRow} ${c.active ? '' : s.inactive}`}>
                    <span className={s.rowText}>
                      <span className={s.rowTitle}>{c.title}</span>
                      <span className="sub">{serving.length ? serving.join(', ') : 'No one serving'}</span>
                      {c.multiple || !c.active ? (
                        <span className="row wrap" style={{ gap: 6, paddingTop: 3 }}>
                          {c.multiple ? <Badge icon="people">Several serve at once</Badge> : null}
                          {c.active ? null : <Badge>Removed</Badge>}
                        </span>
                      ) : null}
                    </span>
                    {!isAdmin ? null : c.active ? (
                      <span className={s.rowActions}>
                        <button type="button" className="btn" onClick={() => setOpen({ kind: 'edit', calling: c })}>
                          Edit<span className="visually-hidden"> {c.title}</span>
                        </button>
                        <button type="button" className="btn danger" onClick={() => setOpen({ kind: 'remove', calling: c })}>
                          Remove<span className="visually-hidden"> {c.title}</span>
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="btn" onClick={() => change(() => api('POST', `callings/${encodeURIComponent(c.id)}/restore`), serving.length ? `${c.title} is back.` : `${c.title} is back, and in Open callings.`)}>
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

      <section className={`panel ${s.narrow}`} aria-labelledby="left-vacant">
        <h3 id="left-vacant">Left vacant</h3>
        <p className="sub" style={{ padding: '4px 0 6px' }}>
          Callings taken out of Open callings on purpose. Bring one back when it is time to fill it.
        </p>
        {dir.vacant.length === 0 ? <p className="sub">No calling is left vacant.</p> : null}
        <ul className={s.plain}>
          {dir.vacant.map((v) => (
            <li key={v.openingId} className={`${s.item} ${s.itemRow}`}>
              <span className={s.rowTitle}>{v.title}</span>
              {canEdit ? (
                <button type="button" className="btn" onClick={() => change(() => api('POST', `openings/${encodeURIComponent(v.openingId)}/restore`), `${v.title} is back in Open callings.`)}>
                  Bring back<span className="visually-hidden"> {v.title}</span>
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {open?.kind === 'organization' ? (
        <NameDialog title="Add organization" label="Name" action="Add organization" onClose={close} onSave={(name) => change(() => api('POST', 'organizations', { name }), `${name} was added.`)}>
          <p className="sub">An organization is the heading its callings are listed under, such as Primary or Sunday School.</p>
        </NameDialog>
      ) : null}
      {open?.kind === 'calling' ? <AddCallingDialog organizationId={open.organizationId} onClose={close} /> : null}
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

/** Editing a calling's title and whether several serve in it. Adding is AddCallingDialog; removing has its own button. */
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
          <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} />
          <span>
            More than one person can serve in this
            <span className="sub"> · teachers, ward missionaries, committee members</span>
          </span>
        </label>
      </form>
    </Dialog>
  );
}
