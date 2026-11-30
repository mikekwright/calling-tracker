'use client';
// "Add a calling": organization (pick one or type a new one), title, and whether it is distinct
// (only one person at a time, the default) or shared. Saving adds the calling to the ward's list
// and, unless told not to, puts it in Proposals (Open callings), since nobody serves in it yet.
// Directory → Callings is the one place callings are made; it only needs the board data.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, useBoard } from './api';
import { Dialog } from './components';

const NEW = '__new__';

export interface AddCallingDialogProps {
  onClose: () => void;
  /** Starts with this organization chosen. */
  organizationId?: string;
  /** Called after the calling is added. */
  onDone?: (calling: { id: string; title: string; openingId: string }) => void;
  /** Extra content under the form, such as a way to pick an existing calling instead. */
  children?: ReactNode;
  /** Offers adding the calling to the list only, without putting it in Proposals. */
  offerListOnly?: boolean;
}

export function AddCallingDialog({ onClose, organizationId, onDone, children, offerListOnly }: AddCallingDialogProps) {
  const { board, act } = useBoard();
  const organizations = board?.organizations ?? [];
  const [orgId, setOrgId] = useState(organizationId ?? organizations[0]?.id ?? NEW);
  const [orgName, setOrgName] = useState('');
  const [title, setTitle] = useState('');
  // A new calling is distinct (only one person at a time) unless unticked.
  const [distinct, setDistinct] = useState(true);
  const [toProposals, setToProposals] = useState(true);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const orgNameRef = useRef<HTMLInputElement>(null);

  // The dialog takes focus first; then the first field to fill in gets it.
  useEffect(() => {
    const frame = requestAnimationFrame(() => (orgId === NEW && !organizations.length ? orgNameRef : titleRef).current?.focus());
    return () => cancelAnimationFrame(frame);
    // Only when the dialog opens.
  }, []);

  const typedOrg = orgName.trim();
  const sameName = orgId === NEW ? organizations.find((o) => o.name.toLowerCase() === typedOrg.toLowerCase()) : undefined;
  const ready = !!title.trim() && (orgId !== NEW || !!typedOrg);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    const name = title.trim();
    setBusy(true);
    const out: { made?: { id: string; title: string; openingId: string | null } } = {};
    const multiple = !distinct;
    const open = !offerListOnly || toProposals;
    const body = orgId === NEW && !sameName ? { organizationName: typedOrg, title: name, multiple, open } : { organizationId: sameName?.id ?? orgId, title: name, multiple, open };
    const ok = await act(async () => {
      out.made = await api('POST', 'callings/new', body);
    }, open ? `${name} was added. It is in Proposals.` : `${name} was added to the list of callings.`);
    setBusy(false);
    if (ok && out.made) {
      const { openingId } = out.made;
      if (openingId) onDone?.({ ...out.made, openingId });
      onClose();
    }
  };

  return (
    <Dialog
      title="Add a calling"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={`${id}-form`} className="btn primary" disabled={busy || !ready}>
            Add calling
          </button>
        </>
      }
    >
      <form id={`${id}-form`} className="stack" style={{ gap: 14 }} onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${id}-org`}>Organization</label>
          <select id={`${id}-org`} className="input" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
            <option value={NEW}>New organization…</option>
          </select>
        </div>
        {orgId === NEW ? (
          <div className="field">
            <label htmlFor={`${id}-org-name`}>New organization’s name</label>
            <input
              id={`${id}-org-name`}
              ref={orgNameRef}
              className="input"
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              maxLength={200}
              autoComplete="off"
              placeholder="For example: Sunday School"
              aria-describedby={sameName ? `${id}-org-same` : undefined}
            />
            {sameName ? (
              <span id={`${id}-org-same`} className="sub">
                {sameName.name} already exists; the calling goes there.
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor={`${id}-title`}>Title</label>
          <input id={`${id}-title`} ref={titleRef} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoComplete="off" placeholder="For example: Sunday School Teacher" />
        </div>
        <label className="check">
          <input type="checkbox" checked={distinct} onChange={(e) => setDistinct(e.target.checked)} />
          <span>
            Distinct (only one person at a time)
            <span className="sub"> · untick for callings several people share, such as teachers or ward missionaries</span>
          </span>
        </label>
        {offerListOnly ? (
          <label className="check">
            <input type="checkbox" checked={toProposals} onChange={(e) => setToProposals(e.target.checked)} />
            <span>
              Someone is needed now: put it in Proposals
              <span className="sub"> · untick to add it to the list only</span>
            </span>
          </label>
        ) : (
          <p className="sub">Nobody serves in it yet, so it goes into Proposals.</p>
        )}
        {children}
      </form>
    </Dialog>
  );
}
