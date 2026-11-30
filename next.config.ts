import type { NextConfig } from 'next';

const config: NextConfig = {
  // The database drivers are loaded by Node at run time, not bundled.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  // A self-contained server folder, used by the Nix package.
  output: 'standalone',
  // The development server refuses its own scripts and hot-reload socket to any host but
  // localhost unless it is listed, which left every screen on "Loading…" at http://127.0.0.1.
  allowedDevOrigins: ['127.0.0.1'],
  // The Start page was folded into the board's start section; old links and bookmarks land there.
  async redirects() {
    return [{ source: '/start/:rest*', destination: '/board', permanent: false }];
  },
};

export default config;
