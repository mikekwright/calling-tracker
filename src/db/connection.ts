// Works out how to connect to a real Postgres server from DATABASE_URL and the
// environment, and refuses the one combination that is never wanted: a hosted
// (production) copy sending the ward's data to another machine in the clear.
//
// Kept apart from the adapter so it can be tested without a server.

export interface PgConnection {
  connectionString: string;
  /** Set only when DATABASE_CA_CERT is given; otherwise `pg` reads TLS settings from the string. */
  ssl?: { ca: string; rejectUnauthorized: true; checkServerIdentity?: () => undefined };
}

type Env = Record<string, string | undefined>;

/** Parameters of the connection string that `pg` turns into TLS settings. */
const TLS_PARAMS = ['sslmode', 'ssl', 'uselibpqcompat', 'sslrootcert'];

export function pgConnection(connectionString: string, env: Env = process.env): PgConnection {
  const target = readTarget(connectionString);
  const ca = readCaCertificate(env.DATABASE_CA_CERT);

  if (ca) {
    if (!target.url) throw new Error('DATABASE_CA_CERT is set, but DATABASE_URL is not a postgres:// address, so there is no server certificate to check. Remove DATABASE_CA_CERT or use a postgres:// address.');
    const mode = target.url.searchParams.get('sslmode');
    const ssl = target.url.searchParams.get('ssl');
    if (mode === 'disable' || ssl === '0' || ssl === 'false') {
      throw new Error('DATABASE_CA_CERT is set, but DATABASE_URL turns encryption off (sslmode=disable or ssl=0). Remove one of the two.');
    }
    // `pg` lets TLS settings in the string override the ones passed alongside it,
    // so they are taken out of the string here and replaced by ours.
    for (const name of TLS_PARAMS) target.url.searchParams.delete(name);
    return {
      connectionString: target.url.toString(),
      ssl: {
        ca,
        rejectUnauthorized: true,
        // sslmode=verify-ca: check the certificate chain but not the host name (as libpq does).
        ...(mode === 'verify-ca' ? { checkServerIdentity: () => undefined } : {}),
      },
    };
  }

  if (env.NODE_ENV === 'production' && !target.local && !target.encrypted && !envEncrypts(env) && env.DATABASE_ALLOW_UNENCRYPTED !== '1') {
    throw new Error(
      `Refusing to connect to the database at ${target.host || 'the configured host'} without encryption in production. ` +
        'Set DATABASE_CA_CERT to the database\'s CA certificate (verified), or add ?uselibpqcompat=true&sslmode=require to DATABASE_URL (encrypted, not verified). ' +
        'If the connection really is private, set DATABASE_ALLOW_UNENCRYPTED=1.',
    );
  }
  return { connectionString };
}

/** `pg` also reads PGSSLMODE when the string has no TLS setting. */
function envEncrypts(env: Env): boolean {
  return ['prefer', 'require', 'verify-ca', 'verify-full', 'no-verify'].includes(env.PGSSLMODE ?? '');
}

function readTarget(connectionString: string): { url?: URL; host: string; local: boolean; encrypted: boolean } {
  // Unix socket forms: "/run/postgresql dbname" and "socket:/run/postgresql?db=dbname".
  if (connectionString.startsWith('/') || connectionString.startsWith('socket:')) return { host: '', local: true, encrypted: false };
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    // Not something we can read (for example "postgres://user@/db"). Only a missing
    // host parses that way in `pg`, which means a unix socket.
    return { host: '', local: true, encrypted: false };
  }
  const q = url.searchParams;
  const host = (q.get('host') || decodeURIComponent(url.hostname)).replace(/^\[(.+)\]$/, '$1').toLowerCase();
  const local = host === '' || host.startsWith('/') || host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
  const mode = q.get('sslmode');
  const encrypted =
    mode !== 'disable' &&
    (mode !== null || q.get('ssl') === 'true' || q.get('ssl') === '1' || q.get('ssl') === 'no-verify' || q.has('sslcert') || q.has('sslkey') || q.has('sslrootcert') || q.get('sslnegotiation') === 'direct');
  return { url, host, local, encrypted };
}

/**
 * Accepts the certificate as PEM text, as PEM with "\n" written out (for hosts
 * whose settings are one line), or as base64 of the PEM file.
 */
export function readCaCertificate(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  const marker = '-----BEGIN CERTIFICATE-----';
  if (raw.includes(marker)) return raw.replace(/\\n/g, '\n');
  const decoded = Buffer.from(raw, 'base64').toString('utf8');
  if (decoded.includes(marker)) return decoded;
  throw new Error('DATABASE_CA_CERT is set but is not a certificate. Paste the whole PEM file, from "-----BEGIN CERTIFICATE-----" to "-----END CERTIFICATE-----".');
}
