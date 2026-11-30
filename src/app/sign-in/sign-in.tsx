'use client';
// Sign-in, first-run setup and accepting an invite. All three end the same way:
// the browser makes or uses a passkey, the server checks it and sets the session cookie.
import { WebAuthnError, browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import Link from 'next/link';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, api, type SessionUser } from '../ui/api';
import { Icon } from '../ui/components';
import styles from './sign-in.module.css';

interface AuthState {
  authMode: 'dev' | 'passkey';
  hasUsers: boolean;
  canSetup: boolean;
}
type Busy = 'signin' | 'setup' | 'invite' | null;

/** Turns a failure into a sentence for the person. Browser passkey errors arrive as named exceptions. */
function explain(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  const name = err instanceof Error ? err.name : '';
  const code = err instanceof WebAuthnError ? err.code : '';
  if (code === 'ERROR_INVALID_DOMAIN' || code === 'ERROR_INVALID_RP_ID' || name === 'SecurityError') return 'Passkeys do not work at this address. Open the site at its usual address and try again.';
  if (code === 'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT' || code === 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT') return 'That device cannot hold the kind of passkey this site needs. Try your phone or a password manager.';
  if (code === 'ERROR_CEREMONY_ABORTED' || name === 'NotAllowedError' || name === 'AbortError') return 'The passkey prompt was closed or ran out of time. Try again when you are ready.';
  return 'The passkey could not be used. Try again.';
}

async function registerPasskey(name: string, code: string) {
  const { challengeId, options } = await api('POST', 'auth/register/options', { name, code });
  const response = await startRegistration({ optionsJSON: options });
  await api('POST', 'auth/register/verify', { challengeId, response });
}

async function signInWithPasskey() {
  const { challengeId, options } = await api('POST', 'auth/login/options');
  const response = await startAuthentication({ optionsJSON: options });
  await api('POST', 'auth/login/verify', { challengeId, response });
}

function Notice({ children, alert }: { children: ReactNode; alert?: boolean }) {
  return (
    <div className={`notice warn ${styles.alert}`} role={alert ? 'alert' : undefined}>
      <Icon name="alert" />
      <div className="grow">{children}</div>
    </div>
  );
}

function CodeForm(props: {
  nameLabel: string;
  nameHint?: string;
  nameRequired: boolean;
  codeLabel: string;
  codeHint?: string;
  initialCode?: string;
  action: string;
  working: boolean;
  disabled: boolean;
  onSubmit: (name: string, code: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [code, setCode] = useState(props.initialCode ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onSubmit(name.trim(), code.trim());
  };
  return (
    <form className={styles.form} onSubmit={submit}>
      <div className="field">
        <label htmlFor={`${id}-name`}>{props.nameLabel}</label>
        <input id={`${id}-name`} className="input" name="name" value={name} onChange={(e) => setName(e.target.value)} required={props.nameRequired} maxLength={80} autoComplete="name" aria-describedby={props.nameHint ? `${id}-name-hint` : undefined} />
        {props.nameHint ? (
          <span className="sub" id={`${id}-name-hint`}>
            {props.nameHint}
          </span>
        ) : null}
      </div>
      <div className="field">
        <label htmlFor={`${id}-code`}>{props.codeLabel}</label>
        <input
          id={`${id}-code`}
          className="input"
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          maxLength={500}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={props.codeHint ? `${id}-code-hint` : undefined}
        />
        {props.codeHint ? (
          <span className="sub" id={`${id}-code-hint`}>
            {props.codeHint}
          </span>
        ) : null}
      </div>
      <button type="submit" className="btn primary block" disabled={props.disabled}>
        {props.working ? 'Waiting for your passkey…' : props.action}
      </button>
    </form>
  );
}

export function SignIn({ invite }: { invite: string }) {
  const [state, setState] = useState<AuthState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [me, setMe] = useState<SessionUser | null>(null);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState('');
  const [inviteOpen, setInviteOpen] = useState(invite !== '');

  useEffect(() => {
    setSupported(browserSupportsWebAuthn());
    // The code is in the form now; it does not need to stay in the address bar or the history.
    if (invite) window.history.replaceState(null, '', '/sign-in');
  }, [invite]);

  useEffect(() => {
    let stop = false;
    setLoadError('');
    api<AuthState>('GET', 'auth/state')
      .then((s) => !stop && setState(s))
      .catch((err) => !stop && setLoadError(explain(err)));
    // Someone already signed in may have come here by the back button.
    api<{ user: SessionUser }>('GET', 'session')
      .then((s) => !stop && setMe(s.user))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [attempt]);

  const run = async (kind: Exclude<Busy, null>, work: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    try {
      await work();
      // A full load, so the app starts from the new session.
      window.location.assign('/board');
    } catch (err) {
      setError(explain(err));
      setBusy(null);
    }
  };

  const passkeyMode = state?.authMode === 'passkey';
  return (
    <main className={styles.page}>
      <div className={styles.box}>
        <header className={styles.head}>
          <span className="sub" style={{ fontSize: 12, fontWeight: 500 }}>
            Calling Tracker
          </span>
          <h1>Sign in</h1>
        </header>

        {loadError ? (
          <Notice alert>
            <p>{loadError}</p>
            <button className="btn" style={{ marginTop: 10 }} onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </Notice>
        ) : null}
        {!state && !loadError ? (
          <p className="sub" role="status">
            Checking…
          </p>
        ) : null}

        {state?.authMode === 'dev' ? (
          <section className={`panel ${styles.section}`}>
            <h2>No sign-in needed</h2>
            <p>This copy runs in dev mode with a test user and invented data. Passkeys are turned off.</p>
            <Link className="btn primary block" href="/board">
              Go to the board
            </Link>
          </section>
        ) : null}

        {passkeyMode && me ? (
          <section className={`panel ${styles.section}`}>
            <p>
              You are signed in as <strong>{me.name}</strong>.
            </p>
            <Link className="btn block" href="/board">
              Go to the board
            </Link>
          </section>
        ) : null}

        {passkeyMode && !supported ? <Notice>This browser cannot use passkeys. Try a current version of Safari, Chrome, Edge or Firefox.</Notice> : null}
        {passkeyMode && error ? <Notice alert>{error}</Notice> : null}

        {passkeyMode && state.canSetup ? (
          <section className={`panel ${styles.section}`} aria-labelledby="setup-title">
            <h2 id="setup-title">Set up this tracker</h2>
            <p className="sub">Nobody has signed in here yet. Enter the setup code from the server&apos;s configuration to create the first admin. Your device will then ask to save a passkey.</p>
            <CodeForm nameLabel="Your name" nameRequired codeLabel="Setup code" action="Create the first admin" working={busy === 'setup'} disabled={busy !== null || !supported} onSubmit={(name, code) => run('setup', () => registerPasskey(name, code))} />
          </section>
        ) : null}

        {passkeyMode && !state.hasUsers && !state.canSetup ? <Notice>Nobody can sign in yet. Whoever runs this server needs to set a setup code (SETUP_CODE) so the first admin can register.</Notice> : null}

        {passkeyMode && state.hasUsers ? (
          <section className={`panel ${styles.section}`}>
            <p className="sub">Use the passkey you saved when you first joined. Your device will ask for your fingerprint, face or screen lock.</p>
            <button className="btn primary block" disabled={busy !== null || !supported} onClick={() => run('signin', signInWithPasskey)}>
              {busy === 'signin' ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
            </button>
          </section>
        ) : null}

        {passkeyMode ? (
          <details className={`panel ${styles.more}`} open={inviteOpen} onToggle={(e) => setInviteOpen(e.currentTarget.open)}>
            <summary>
              I have an invite
              <Icon name="chevron" />
            </summary>
            <div className={styles.section}>
              <p className="sub">An admin sends you a link or a code. It works once. Your device will ask to save a passkey, and after that you sign in with it.</p>
              <CodeForm
                nameLabel="Your name (optional)"
                nameHint="Leave empty to use the name on the invite."
                nameRequired={false}
                codeLabel="Invite code"
                initialCode={invite}
                action="Create my passkey"
                working={busy === 'invite'}
                disabled={busy !== null || !supported}
                onSubmit={(name, code) => run('invite', () => registerPasskey(name, code))}
              />
            </div>
          </details>
        ) : null}
      </div>
    </main>
  );
}
