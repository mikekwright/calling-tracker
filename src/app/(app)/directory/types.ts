// Shapes the Directory screens get from the API, and what every tab is handed.
import type { getDirectory, getPersonRecord } from '@/domain/board';
import type { ImportPlan } from '@/domain/transfer';

export type Directory = Awaited<ReturnType<typeof getDirectory>>;
export type DirPerson = Directory['people'][number];
export type DirCalling = Directory['callings'][number];
export type DirLeader = Directory['leaders'][number];
export type PersonRecord = Awaited<ReturnType<typeof getPersonRecord>>;
export type { ImportPlan };

export interface TabProps {
  dir: Directory;
  /** Runs a change, shows any refusal, then reloads the directory. Resolves true when it worked. */
  change: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  /** Editors and admins: people, current callings, notes, bringing back a vacant calling. */
  canEdit: boolean;
  /** Admins only: organizations, callings, assignees, import and export. */
  isAdmin: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2024-03-10" becomes "Mar 10, 2024". Anything else is shown as it is. */
export function dayText(day: string | null): string {
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}, ${m[1]}` : (day ?? '');
}
export const whenText = (at: Date | string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
