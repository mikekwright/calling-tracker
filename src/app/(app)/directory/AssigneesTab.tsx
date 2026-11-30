'use client';
// Assignees: the people who can be made responsible for a step on the board, in two groups.
import { useState, type FormEvent } from 'react';
import { api } from '../../ui/api';
import { Badge, Icon } from '../../ui/components';
import { NameDialog } from './NameDialog';
import s from './directory.module.css';
import type { DirLeader, TabProps } from './types';

const GROUPS = [
  { id: 'calling', title: 'Extend calls and set apart', about: 'Can be chosen to meet with someone about a call or release, and to set them apart.', placeholder: 'For example: Bishop Hall' },
  { id: 'recording', title: 'Record', about: 'Can be chosen to record a call or release once it has been announced.', placeholder: 'For example: Clerk Lee' },
] as const;

export function AssigneesTab({ dir, change, isAdmin }: TabProps) {
  const [renaming, setRenaming] = useState<DirLeader | null>(null);
  return (
    <div className={s.pair}>
      {GROUPS.map((g) => {
        const list = dir.leaders.filter((l) => l.group === g.id);
        const sorted = [...list.filter((l) => l.active), ...list.filter((l) => !l.active)];
        return (
          <section key={g.id} className="panel" aria-labelledby={`assignees-${g.id}`}>
            <h3 id={`assignees-${g.id}`}>
              {g.title} <span className={`count ${s.count}`}>{list.filter((l) => l.active).length}</span>
            </h3>
            <p className="sub" style={{ padding: '4px 0 6px' }}>
              {g.about}
            </p>
            {sorted.length === 0 ? <p className="sub">No one yet.</p> : null}
            <ul className={s.plain}>
              {sorted.map((l) => (
                <li key={l.id} className={`${s.item} ${s.itemRow} ${l.active ? '' : s.inactive}`}>
                  <span className={s.rowText}>
                    <span className={s.rowTitle}>{l.name}</span>
                    {l.active ? null : (
                      <span>
                        <Badge>Inactive</Badge>
                      </span>
                    )}
                  </span>
                  {isAdmin ? (
                    <span className="row wrap" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn" onClick={() => setRenaming(l)}>
                        Rename<span className="visually-hidden"> {l.name}</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => change(() => api('PATCH', `leaders/${encodeURIComponent(l.id)}`, { active: !l.active }), l.active ? `${l.name} can no longer be chosen for new steps.` : `${l.name} can be chosen again.`)}
                      >
                        {l.active ? 'Deactivate' : 'Reactivate'}
                        <span className="visually-hidden"> {l.name}</span>
                      </button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {isAdmin ? <AddAssignee group={g.id} label={`Add to “${g.title}”`} placeholder={g.placeholder} change={change} /> : null}
          </section>
        );
      })}
      {renaming ? (
        <NameDialog
          title="Rename assignee"
          label="Name"
          action="Save name"
          initial={renaming.name}
          onClose={() => setRenaming(null)}
          onSave={(name) => change(() => api('PATCH', `leaders/${encodeURIComponent(renaming.id)}`, { name }), `Renamed to ${name}.`)}
        />
      ) : null}
    </div>
  );
}

function AddAssignee({ group, label, placeholder, change }: { group: DirLeader['group']; label: string; placeholder: string; change: TabProps['change'] }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setBusy(true);
    if (await change(() => api('POST', 'leaders', { name: clean, group }), `${clean} was added.`)) setName('');
    setBusy(false);
  };
  return (
    <form className={s.addBox} onSubmit={submit}>
      <div className="field">
        <label htmlFor={`add-assignee-${group}`}>{label}</label>
        <div className={s.inline}>
          <input id={`add-assignee-${group}`} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="off" placeholder={placeholder} />
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            <Icon name="plus" /> Add
          </button>
        </div>
      </div>
    </form>
  );
}
