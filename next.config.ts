import type { NextConfig } from 'next';

const config: NextConfig = {
  // The database drivers are loaded by Node at run time, not bundled.
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  // A self-contained server folder, used by the Nix package.
  output: 'standalone',
};

export default config;
