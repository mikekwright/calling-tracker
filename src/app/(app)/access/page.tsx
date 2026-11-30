'use client';
// Who can sign in, and invites for people who cannot yet. Admins only; the API
// refuses everyone else whatever this page shows.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api, useBoard, useToast, type SessionUser } from '../../ui/api';
import { Avatar, Badge, Dialog } from '../../ui/components';
import styles from './access.module.css';

type Role = SessionUser['role'];
interface AccessUser {
  id: string;
  name: string;
  role: Role;
  createdAt: string;
  passkeys: number;
  you: boolean;
}
interface Invite {
  code: string;
  name: string;
  role: Role;
  createdBy: string;
  expiresAt: string;
  expired: boolean;
}

const ROLES: { value: Role; word: string; can: string }[] = [
  { value: 'admin', word: 'Admin', can: 'do everything, including who has access, callings and imports' },
  { value: 'editor', word: 'Editor', can: 'move changes along the board and edit people' },
  { value: 'viewer', word: 'Viewer', can: 'look, but not change anything' },
];
const word = (role: Role) => ROLES.find((r) => r.value === role)!.word;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function RoleSelect({ id, value, onChange, disabled }: { id: string; value: Role; onChange: (role: Role) => void; disabled?: boolean }) {
  return (
    <select id={id} className="input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Role)}>
      {ROLES.map((r) => (
        <option key={r.value} value={r.value}>
          {r.word}
        </option>
      ))}
    </select>
  );
}

function InviteRow({ invite, origin, fresh, onRevoke }: { invite: Invite; origin: string; fresh: boolean; onRevoke: () => void }) {
  const id = useId();
  const toast = useToast();
  const field = useRef<HTMLInputElement>(null);
  const link = `${origin}/sign-in?invite=${encodeURIComponent(invite.code)}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.say(`Link for ${invite.name} copied.`);
    } catch {
      // No clipboard access (an older browser, or permission refused): leave it selected to copy by hand.
      field.current?.focus();
      field.current?.select();
      toast.say('The link is selected. Copy it from the box.');
    }
  };
  return (
    <li className={`${styles.invite} ${fresh ? styles.fresh : ''}`}>
      <div className={styles.inviteHead}>
        <span className={styles.name}>{invite.name}</span>
        <Badge>{word(invite.role)}</Badge>
        {invite.expired ? <Badge warn>Expired {day(invite.expiresAt)}</Badge> : <span className="sub">Works once, until {day(invite.expiresAt)}</span>}
      </div>
      {invite.expired ? null : (
        <>
          <div className={styles.link}>
            <div className="field grow">
              <label htmlFor={`${id}-link`}>Sign-in link for {invite.name}</label>
              <input id={`${id}-link`} ref={field} className="input" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            </div>
            <button className="btn primary" onClick={copy}>
              Copy link
            </button>
          </div>
          <p className="sub">
            Or give them the code to type in: <span className={styles.code}>{invite.code}</span>
          </p>
        </>
      )}
      <div className="row">
        <button className="btn danger" onClick={onRevoke} aria-label={`${invite.expired ? 'Remove' : 'Revoke'} the invite for ${invite.name}`}>
          {invite.expired ? 'Remove' : 'Revoke'}
        </button>
      </div>
    </li>
  );
}

function Access() {
  const id = useId();
  const toast = useToast();
  const [users, setUsers] = useState<AccessUser[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<AccessUser | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [freshCode, setFreshCode] = useState('');
  const [origin, setOrigin] = useState('');

  const load = useCallback(async () => {
    const [u, i] = await Promise.all([api<AccessUser[]>('GET', 'auth/users'), api<Invite[]>('GET', 'auth/invites')]);
    setUsers(u);
    setInvites(i);
  }, []);
  useEffect(() => {
    setOrigin(window.location.origin);
    load().catch(toast.fail);
  }, [load, toast]);

  /** Runs one change, then shows what the server now holds, whether or not it worked. */
  const change = async (work: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try {
      await work();
      toast.say(done);
      return true;
    } catch (err) {
      toast.fail(err);
      return false;
    } finally {
      await load().catch(() => {});
      setSaving(false);
    }
  };

  const setUserRole = async (u: AccessUser, next: Role) => {
    if (next === u.role) return;
    const ok = await change(() => api('PATCH', `auth/users/${encodeURIComponent(u.id)}`, { role: next }), `${u.name} is now ${word(next).toLowerCase()}.`);
    // No longer an admin: this page is not theirs any more.
    if (ok && u.you && next !== 'admin') window.location.assign('/board');
  };
  const remove = async (u: AccessUser) => {
    setRemoving(null);
    const ok = await change(() => api('DELETE', `auth/users/${encodeURIComponent(u.id)}`), `${u.name} can no longer sign in.`);
    if (ok && u.you) window.location.assign('/sign-in');
  };
  const invite = async (e: FormEvent) => {
    e.preventDefault();
    const out: { made?: Invite } = {};
    const ok = await change(async () => {
      out.made = await api<Invite>('POST', 'auth/invites', { name: name.trim(), role });
    }, `Invite ready. Send the link to ${name.trim()} yourself.`);
    if (ok && out.made) {
      setFreshCode(out.made.code);
      setName('');
    }
  };
  const revoke = (i: Invite) => change(() => api('DELETE', `auth/invites/${encodeURIComponent(i.code)}`), `The invite for ${i.name} no longer works.`);

  if (!users)
    return (
      <p className="sub" role="status">
        Loading…
      </p>
    );
  return (
    <>
      <div className="page-head">
        <h2 style={{ fontSize: 22 }}>Access</h2>
      </div>
      <div className={styles.grid}>
        <section className={`panel ${styles.section}`} aria-labelledby={`${id}-people`}>
          <h2 id={`${id}-people`}>People who can sign in</h2>
          <ul className={styles.roles}>
            {ROLES.map((r) => (
              <li key={r.value} className="sub">
                <strong>{r.word}</strong> can {r.can}.
              </li>
            ))}
          </ul>
          <ul className={styles.list}>
            {users.map((u) => (
              <li key={u.id} className={styles.item}>
                <div className={styles.who}>
                  <Avatar name={u.name} />
                  <div className="stack grow" style={{ gap: 2 }}>
                    <span className="row wrap" style={{ gap: 6 }}>
                      <span className={styles.name}>{u.name}</span>
                      {u.you ? <Badge>You</Badge> : null}
                    </span>
                    <span className="sub">Joined {day(u.createdAt)}</span>
                  </div>
                </div>
                <div className={styles.controls}>
                  <label className="visually-hidden" htmlFor={`${id}-role-${u.id}`}>
                    Role for {u.name}
                  </label>
                  <div className={styles.role}>
                    <RoleSelect id={`${id}-role-${u.id}`} value={u.role} disabled={saving} onChange={(next) => setUserRole(u, next)} />
                  </div>
                  <button className="btn danger" disabled={saving} onClick={() => setRemoving(u)} aria-label={`Remove ${u.name}`}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className={`panel ${styles.section}`} aria-labelledby={`${id}-invites`}>
          <h2 id={`${id}-invites`}>Invite someone</h2>
          <p className="sub">An invite is a link that lets one person create their passkey. It works once and lasts seven days. Send it yourself, by a message only they will see.</p>
          <form className={styles.form} onSubmit={invite}>
            <div className="field">
              <label htmlFor={`${id}-name`}>Name of the person</label>
              <input id={`${id}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor={`${id}-role`}>Role</label>
              <RoleSelect id={`${id}-role`} value={role} onChange={setRole} />
            </div>
            <button type="submit" className="btn primary" disabled={saving || !name.trim()}>
              Create invite
            </button>
          </form>

          <h3 style={{ marginTop: 6 }}>Waiting to be used</h3>
          {invites.length === 0 ? (
            <div className="empty">No invites are waiting.</div>
          ) : (
            <ul className={styles.list}>
              {invites.map((i) => (
                <InviteRow key={i.code} invite={i} origin={origin} fresh={i.code === freshCode} onRevoke={() => revoke(i)} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {removing ? (
        <Dialog
          title={`Remove ${removing.name}?`}
          width={480}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Keep
              </button>
              <button className="btn primary" onClick={() => remove(removing)}>
                Remove {removing.name}
              </button>
            </>
          }
        >
          <p>
            {removing.you ? 'You will be signed out and your passkey will stop working here.' : `${removing.name} will be signed out everywhere and their passkey will stop working here.`} Getting back in needs a new invite. What they did on the board stays in the history under their name.
          </p>
        </Dialog>
      ) : null}
    </>
  );
}

export default function AccessPage() {
  const { user, loading } = useBoard();
  if (loading)
    return (
      <p className="sub" role="status">
        Loading…
      </p>
    );
  if (!user) return null;
  if (user.role !== 'admin') return <div className="empty">Only an admin can manage who has access.</div>;
  return <Access />;
}
