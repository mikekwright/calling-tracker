// End-to-end check of passkey sign-in in a real browser, using Chromium's built-in
// virtual authenticator (no hardware, no prompts).
//
// How to run it (there is no npm script for this):
//
//   1. Start the app in passkey mode on an EMPTY database, for example:
//        AUTH_MODE=passkey SETUP_CODE=test-setup-code PGLITE_DIR=.data/e2e npx next dev -p 3103
//   2. In another terminal:
//        node e2e/passkey.mjs http://localhost:3103
//
// It registers the first admin with the setup code, lands on the board, signs out,
// signs back in with the passkey, creates an invite, and registers the invited
// person in a fresh browser. It prints one line per step and exits non-zero, saying
// which step failed and why, on the first failure. It leaves two people (with
// invented names) in the database, so delete that database afterwards.
//
// Settings (environment):
//   SETUP_CODE     the server's setup code. Default: test-setup-code
//   CHROMIUM_PATH  the Chromium or Chrome binary to drive. Default: the newest one under /opt/pw-browsers
//   SHOTS_DIR      if set, screenshots at 1440, 820 and 390 px wide are written there (never inside the repository)
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node e2e/passkey.mjs <base URL>, for example node e2e/passkey.mjs http://localhost:3103');
  process.exit(2);
}
const SETUP_CODE = process.env.SETUP_CODE ?? 'test-setup-code';
const SHOTS_DIR = process.env.SHOTS_DIR ?? '';
const WIDTHS = [1440, 820, 390];
const ADMIN = 'Ada Admin';
const INVITED = 'Eddie Editor';

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const root = '/opt/pw-browsers';
  const found = [];
  if (existsSync(root)) {
    for (const dir of readdirSync(root).filter((d) => /^chromium-\d+$/.test(d))) {
      for (const sub of ['chrome-linux', 'chrome-linux64']) {
        const path = join(root, dir, sub, 'chrome');
        if (existsSync(path)) found.push(path);
      }
    }
  }
  return found.sort().at(-1) ?? '/opt/pw-browsers/chromium-1243/chrome-linux/chrome';
}

class StepError extends Error {}
const check = (ok, message) => {
  if (!ok) throw new StepError(message);
};
let current = 'starting';
async function step(name, fn) {
  current = name;
  await fn();
  console.log(`ok   ${name}`);
}

/** Gives a page an authenticator that holds passkeys and always confirms the person. */
async function addAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { passkeys: async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials };
}

async function getJson(context, path) {
  const res = await context.request.get(`${base}/api/${path}`);
  return { status: res.status(), data: await res.json().catch(() => null) };
}

async function shots(page, name) {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  const before = page.viewportSize();
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${width}.png`), fullPage: true });
  }
  if (before) await page.setViewportSize(before);
}

async function expectSession(context, name, role) {
  const session = await getJson(context, 'session');
  check(session.status === 200, `GET /api/session answered ${session.status}, expected 200`);
  check(session.data.user.name === name && session.data.user.role === role, `signed in as ${JSON.stringify(session.data.user)}, expected ${name} (${role})`);
}

async function main() {
  const executablePath = findChromium();
  check(existsSync(executablePath), `No Chromium at ${executablePath}. Set CHROMIUM_PATH to a Chromium or Chrome binary.`);
  const browser = await chromium.launch({ executablePath, headless: true, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
  try {
    const newContext = async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      context.setDefaultTimeout(20_000);
      // A development server compiles each page the first time it is asked for.
      context.setDefaultNavigationTimeout(90_000);
      return context;
    };
    const adminContext = await newContext();
    const admin = await adminContext.newPage();
    const adminKeys = await addAuthenticator(adminContext, admin);
    let inviteLink = '';
    let inviteCode = '';

    await step('the server is in passkey mode, empty, and closed to strangers', async () => {
      const state = await getJson(adminContext, 'auth/state');
      check(state.status === 200, `GET /api/auth/state answered ${state.status}. Is the app running at ${base}?`);
      check(state.data.authMode === 'passkey', `the server runs with AUTH_MODE=${state.data.authMode}; start it with AUTH_MODE=passkey`);
      check(!state.data.hasUsers, 'the database already has people in it; this script needs an empty one (use a fresh PGLITE_DIR)');
      check(state.data.canSetup, 'first-run setup is not offered; start the server with SETUP_CODE set');
      for (const path of ['board', 'directory', 'session', 'auth/users', 'export']) {
        const res = await getJson(adminContext, path);
        check(res.status === 401, `GET /api/${path} answered ${res.status} without a session, expected 401`);
      }
    });

    await step('the first person registers with the setup code and lands on the board as admin', async () => {
      await admin.goto(`${base}/sign-in`);
      await admin.getByRole('heading', { name: 'Set up this tracker' }).waitFor();
      await shots(admin, 'sign-in-first-run');
      await admin.getByLabel('Your name', { exact: true }).fill(ADMIN);
      await admin.getByLabel('Setup code').fill('not-the-code');
      await admin.getByRole('button', { name: 'Create the first admin' }).click();
      await admin.getByRole('alert').filter({ hasText: 'That code is not valid or has been used.' }).waitFor();
      check((await adminKeys.passkeys()).length === 0, 'a passkey was created even though the setup code was wrong');
      await shots(admin, 'sign-in-error');
      await admin.getByLabel('Setup code').fill(SETUP_CODE);
      await admin.getByRole('button', { name: 'Create the first admin' }).click();
      await admin.waitForURL(`${base}/board`);
      await expectSession(adminContext, ADMIN, 'admin');
      const passkeys = await adminKeys.passkeys();
      check(passkeys.length === 1 && passkeys[0].isResidentCredential, `expected one discoverable passkey on the authenticator, found ${JSON.stringify(passkeys.map((p) => p.isResidentCredential))}`);
      const cookie = (await adminContext.cookies(base)).find((c) => c.name === 'ct_session');
      check(cookie, 'no ct_session cookie was set');
      check(cookie.httpOnly && cookie.sameSite === 'Lax' && cookie.path === '/', `the session cookie is not HttpOnly, SameSite=Lax, Path=/: ${JSON.stringify({ httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, path: cookie.path })}`);
      check(cookie.secure === base.startsWith('https:'), `the session cookie's Secure flag is ${cookie.secure} on ${base}`);
      const state = await getJson(adminContext, 'auth/state');
      check(state.data.hasUsers && !state.data.canSetup, 'first-run setup is still offered after the first admin registered');
    });

    await step('signing out ends the session', async () => {
      await admin.getByText(ADMIN, { exact: true }).waitFor();
      await admin.getByRole('button', { name: 'Sign out' }).click();
      await admin.waitForURL(`${base}/sign-in`);
      check(!(await adminContext.cookies(base)).some((c) => c.name === 'ct_session' && c.value), 'the session cookie is still there after signing out');
      const board = await getJson(adminContext, 'board');
      check(board.status === 401, `GET /api/board answered ${board.status} after signing out, expected 401`);
      await admin.goto(`${base}/board`);
      await admin.waitForURL(`${base}/sign-in`);
    });

    await step('signing back in with the passkey works, with no name typed', async () => {
      const button = admin.getByRole('button', { name: 'Sign in with a passkey' });
      await button.waitFor();
      check((await admin.getByRole('heading', { name: 'Set up this tracker' }).count()) === 0, 'the first-run form is still shown although an admin exists');
      await shots(admin, 'sign-in');
      await button.click();
      await admin.waitForURL(`${base}/board`);
      await expectSession(adminContext, ADMIN, 'admin');
    });

    await step('the admin creates an invite on the Access page', async () => {
      await admin.getByRole('link', { name: 'Access' }).click();
      await admin.waitForURL(`${base}/access`);
      await admin.getByRole('heading', { name: 'People who can sign in' }).waitFor();
      await admin.getByLabel('Name of the person').fill(INVITED);
      await admin.getByLabel('Role', { exact: true }).selectOption('editor');
      await admin.getByRole('button', { name: 'Create invite' }).click();
      const link = admin.getByLabel(`Sign-in link for ${INVITED}`);
      await link.waitFor();
      inviteLink = await link.inputValue();
      check(inviteLink.startsWith(`${base}/sign-in?invite=`), `the invite link is ${inviteLink}, expected it to start with ${base}/sign-in?invite=`);
      inviteCode = new URL(inviteLink).searchParams.get('invite') ?? '';
      check(inviteCode.length >= 32, 'the invite code is shorter than expected');
      await shots(admin, 'access');
    });

    const invitedContext = await newContext();
    const invited = await invitedContext.newPage();
    const invitedKeys = await addAuthenticator(invitedContext, invited);

    await step('the invited person registers in a fresh browser from the link', async () => {
      await invited.goto(inviteLink);
      const code = invited.getByLabel('Invite code');
      await code.waitFor();
      check((await code.inputValue()) === inviteCode, 'the invite code from the link was not filled in');
      await invited.waitForURL(`${base}/sign-in`);
      await shots(invited, 'sign-in-invite');
      await invited.getByRole('button', { name: 'Create my passkey' }).click();
      await invited.waitForURL(`${base}/board`);
      await expectSession(invitedContext, INVITED, 'editor');
      check((await invitedKeys.passkeys()).length === 1, 'the invited person has no passkey on their authenticator');
    });

    await step('the invited person is an editor, not an admin', async () => {
      await invited.getByRole('button', { name: 'Sign out' }).waitFor();
      check((await invited.getByRole('link', { name: 'Access' }).count()) === 0, 'an editor is shown the Access link');
      for (const path of ['auth/users', 'auth/invites', 'export']) {
        const res = await getJson(invitedContext, path);
        check(res.status === 403, `GET /api/${path} answered ${res.status} for an editor, expected 403`);
      }
      await invited.goto(`${base}/access`);
      await invited.getByText('Only an admin can manage who has access.').waitFor();
    });

    await step('the invite cannot be used a second time', async () => {
      const strangerContext = await newContext();
      const stranger = await strangerContext.newPage();
      const strangerKeys = await addAuthenticator(strangerContext, stranger);
      await stranger.goto(inviteLink);
      await stranger.getByLabel('Invite code').waitFor();
      await stranger.getByRole('button', { name: 'Create my passkey' }).click();
      await stranger.getByRole('alert').filter({ hasText: 'That code is not valid or has been used.' }).waitFor();
      check((await strangerKeys.passkeys()).length === 0, 'a passkey was created for a used invite');
      check((await getJson(strangerContext, 'board')).status === 401, 'a stranger with a used invite can read the board');
      await strangerContext.close();
    });

    await step('the invited person can sign out and back in with their own passkey', async () => {
      await invited.goto(`${base}/board`);
      await invited.getByRole('button', { name: 'Sign out' }).click();
      await invited.waitForURL(`${base}/sign-in`);
      await invited.getByRole('button', { name: 'Sign in with a passkey' }).click();
      await invited.waitForURL(`${base}/board`);
      await expectSession(invitedContext, INVITED, 'editor');
    });

    await step('the admin sees both people and no waiting invite', async () => {
      await admin.reload();
      await admin.getByLabel(`Role for ${INVITED}`).waitFor();
      check((await admin.getByLabel(`Role for ${INVITED}`).inputValue()) === 'editor', `${INVITED} is not listed as an editor`);
      await admin.getByText('No invites are waiting.').waitFor();
      const users = await getJson(adminContext, 'auth/users');
      check(users.data.length === 2 && users.data.every((u) => u.passkeys === 1), `expected two people with one passkey each, got ${JSON.stringify(users.data.map((u) => [u.name, u.passkeys]))}`);
      await shots(admin, 'access-two-people');
    });

    console.log(`\nPASSED: passkey sign-in works end to end at ${base}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  const reason = err instanceof StepError ? err.message : (err?.message ?? String(err)).split('\n').slice(0, 6).join('\n  ');
  console.error(`\nFAILED at step "${current}":\n  ${reason}`);
  process.exit(1);
});
