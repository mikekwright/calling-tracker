'use client';
// Directory: the people, callings and assignees the board works with, kept by hand
// or loaded from a JSON file. Nothing here talks to any outside system.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, useBoard, useToast } from '../../ui/api';
import { AssigneesTab } from './AssigneesTab';
import { CallingsTab } from './CallingsTab';
import { PeopleTab } from './PeopleTab';
import { TransferTab } from './TransferTab';
import s from './directory.module.css';
import type { Directory, TabProps } from './types';

const TABS = [
  { id: 'people', label: 'People' },
  { id: 'callings', label: 'Callings' },
  { id: 'assignees', label: 'Assignees' },
  { id: 'import', label: 'Import and export' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function DirectoryScreen() {
  const params = useSearchParams();
  const requested = params.get('tab');
  const tab: TabId = TABS.find((t) => t.id === requested)?.id ?? 'people';
  const { board, user, readOnly, act } = useBoard();
  const toast = useToast();
  const [dir, setDir] = useState<Directory | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      setDir(await api<Directory>('GET', 'directory'));
      setFailed(false);
    } catch (err) {
      setFailed(true);
      toast.fail(err);
    }
  }, [toast]);
  // Loads at first, and again whenever anyone's change moves the shared version on.
  const version = board?.version;
  useEffect(() => {
    void reload();
  }, [reload, version]);

  const change = useCallback<TabProps['change']>(
    async (fn, done) => {
      const ok = await act(fn, done);
      if (ok) await reload();
      return ok;
    },
    [act, reload],
  );

  // On a phone the tabs scroll sideways; a deep link must not open on a tab that is out of view.
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  const props: TabProps | null = dir ? { dir, change, canEdit: !readOnly, isAdmin: user?.role === 'admin' } : null;
  return (
    <>
      <div className="page-head">
        <div className="stack" style={{ gap: 2 }}>
          <span className="sub">People, callings and who serves where</span>
          <h2 style={{ fontSize: 22 }}>Directory</h2>
        </div>
      </div>
      <nav ref={tabsRef} className={s.tabs} aria-label="Directory sections">
        {TABS.map((t) => (
          <Link key={t.id} href={`/directory?tab=${t.id}`} scroll={false} aria-current={t.id === tab ? 'page' : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {!props ? (
        <div className="empty">{failed ? 'The directory could not be loaded. Reload the page to try again.' : 'Loading…'}</div>
      ) : tab === 'people' ? (
        <PeopleTab {...props} />
      ) : tab === 'callings' ? (
        <CallingsTab {...props} />
      ) : tab === 'assignees' ? (
        <AssigneesTab {...props} />
      ) : (
        <TransferTab {...props} />
      )}
    </>
  );
}

export default function DirectoryPage() {
  return (
    <Suspense fallback={<div className="empty">Loading…</div>}>
      <DirectoryScreen />
    </Suspense>
  );
}
