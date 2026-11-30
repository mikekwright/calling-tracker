'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ApiError, Providers, api, useBoard, useToast } from '../ui/api';

const NAV = [
  { href: '/board', label: 'Board' },
  { href: '/start', label: 'Start' },
  { href: '/archive', label: 'Archive' },
  { href: '/directory', label: 'Directory' },
];

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { user } = useBoard();
  const toast = useToast();
  // Who has access is the admins' business; the API refuses everyone else anyway.
  const nav = user?.role === 'admin' ? [...NAV, { href: '/access', label: 'Access' }] : NAV;
  const signOut = async () => {
    try {
      await api('POST', 'auth/logout');
    } catch (err) {
      // Already signed out is as good as signed out. Anything else: say so and stay put.
      if (!(err instanceof ApiError && err.status === 401)) return toast.fail(err);
    }
    window.location.assign('/sign-in');
  };
  const links = (
    <>
      {nav.map((n) => (
        <Link key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined}>
          {n.label}
        </Link>
      ))}
    </>
  );
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="sub" style={{ fontSize: 12, fontWeight: 500 }}>
            Calling Tracker
          </span>
          <h1>Calling changes</h1>
        </div>
        <nav className="topnav" aria-label="Main">
          {links}
        </nav>
        {user ? (
          <div className="row">
            <span className="sub" title={`Signed in as ${user.name}`}>
              {user.name}
            </span>
            <button className="btn" onClick={signOut}>
              Sign out
            </button>
          </div>
        ) : null}
      </header>
      <main className="main">{children}</main>
      <nav className="bottomnav" aria-label="Main">
        {links}
      </nav>
    </div>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Providers>
      <Shell>{children}</Shell>
    </Providers>
  );
}
