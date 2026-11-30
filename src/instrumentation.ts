// Runs once when the server starts, before it answers anything.
// A production server set to AUTH_MODE=dev must not come up at all: see stopIfNotAllowedToStart.
// The check lives in server/auth.ts, loaded only in the Node.js runtime, as it stops the process.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { stopIfNotAllowedToStart } = await import('@/server/auth');
    stopIfNotAllowedToStart();
  }
}
