'use client';
// Callings by organization, who serves in each now, and callings that were left vacant.
import { useMemo, useState, type FormEvent } from 'react';
import { api } from '../../ui/api';
import { Badge, Dialog, Icon } from '../../ui/components';
import { matches, useFocusOnOpen, useReturnFocus } from '../start/helpers';
import { SearchBox } from '../start/pickers';
import { NameDialog } from './NameDialog';
import s from './directory.module.css';
import type { DirCalling, TabProps } from './types';

type Open = { kind: 'organization' } | { kind: 'calling'; organizationId?: string } | { kind: 'edit'; calling: DirCalling } | null;

export function CallingsTab({ dir, change, canEdit, isAdmin }: TabProps) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);

  const servingIn = useMemo(() => {
    const name = new Map(dir.people.map((p) => [p.id, p.name]));
    const out = new Map<string, string[]>();
    for (const a of dir.assignments) out.set(a.callingId, [...(out.get(a.callingId) ?? []), name.get(a.personId) ?? 'Someone']);
    return out;
  }, [dir]);
  const groups = dir.organizations
    .map((o) => ({ ...o, callings: dir.callings.filter((c) => c.organizationId === o.id && matches(q, c.title, o.name, ...(servingIn.get(c.id) ?? []))) }))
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
            <button type="button" className="btn primary" onClick={() => setOpen({ kind: 'calling' })} disabled={dir.organizations.length === 0}>
              <Icon name="plus" /> Add calling
            </button>
          </>
        ) : null}
      </div>
      {groups.length === 0 ? <div className="empty">{q.trim() ? `No calling matches “${q}”.` : 'No organizations yet. Add one, or import a ward file.'}</div> : null}
      <div className={s.cards}>
        {groups.map((o) => (
          <section key={o.id} className="panel" aria-labelledby={`org-${o.id}`}>
            <div className={s.panelHead}>
              <h3 id={`org-${o.id}`}>
                {o.name} <span className="count">{o.callings.length}</span>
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
                          {c.active ? null : <Badge>Inactive</Badge>}
                        </span>
                      ) : null}
                    </span>
                    {isAdmin ? (
                      <button type="button" className="btn" onClick={() => setOpen({ kind: 'edit', calling: c })}>
                        Edit<span className="visually-hidden"> {c.title}</span>
                      </button>
                    ) : null}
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
      {open?.kind === 'calling' ? <CallingDialog dir={dir} organizationId={open.organizationId} onClose={close} change={change} /> : null}
      {open?.kind === 'edit' ? <CallingDialog dir={dir} calling={open.calling} serving={servingIn.get(open.calling.id)?.length ?? 0} onClose={close} change={change} /> : null}
    </div>
  );
}

interface CallingDialogProps extends Pick<TabProps, 'dir' | 'change'> {
  /** Editing this calling; leave out to add a new one. */
  calling?: DirCalling;
  organizationId?: string;
  /** How many people serve in it now (when editing). */
  serving?: number;
  onClose: () => void;
}

function CallingDialog({ dir, calling, organizationId, serving = 0, change, onClose }: CallingDialogProps) {
  const [orgId, setOrgId] = useState(calling?.organizationId ?? organizationId ?? dir.organizations[0]?.id ?? '');
  const [title, setTitle] = useState(calling?.title ?? '');
  const [multiple, setMultiple] = useState(calling?.multiple ?? false);
  const [active, setActive] = useState(calling?.active ?? true);
  const [busy, setBusy] = useState(false);
  const first = useFocusOnOpen<HTMLInputElement>();
  useReturnFocus();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name) return;
    setBusy(true);
    const ok = calling
      ? await change(() => api('PATCH', `callings/${encodeURIComponent(calling.id)}`, { title: name, multiple, active }), `${name} was saved.`)
      : await change(() => api('POST', 'callings', { organizationId: orgId, title: name, multiple }), `${name} was added.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog
      title={calling ? 'Edit calling' : 'Add calling'}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="calling-dialog" className="btn primary" disabled={busy || !title.trim() || (!calling && !orgId)}>
            {calling ? 'Save changes' : 'Add calling'}
          </button>
        </>
      }
    >
      <form id="calling-dialog" className="stack" style={{ gap: 12 }} onSubmit={submit}>
        {calling ? (
          <p className="sub">
            In {calling.organization}
            {serving ? ` · ${serving} serving now` : ''}
          </p>
        ) : (
          <div className="field">
            <label htmlFor="calling-org">Organization</label>
            <select id="calling-org" className="input" value={orgId} onChange={(e) => setOrgId(e.target.value)} required>
              {dir.organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="calling-title">Title</label>
          <input id="calling-title" ref={first} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoComplete="off" required />
        </div>
        <label className="check">
          <input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} />
          <span>
            Several people serve in this at once
            <span className="sub"> · teachers, ward missionaries, committee members</span>
          </span>
        </label>
        {calling ? (
          <label className="check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>
              Active
              <span className="sub"> · untick for a calling the ward no longer uses; it stops being offered when proposing</span>
            </span>
          </label>
        ) : null}
      </form>
    </Dialog>
  );
}
