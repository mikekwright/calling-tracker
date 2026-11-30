'use client';
// Import and export: a ward as one JSON file ("calling-tracker/v1", see docs/import-format.md).
// A file is always previewed first; nothing is saved until the preview is confirmed.
import { useRef, useState } from 'react';
import { api, useToast } from '../../ui/api';
import { Icon } from '../../ui/components';
import s from './directory.module.css';
import type { ImportPlan, TabProps } from './types';

const SECTIONS: { key: keyof ImportPlan['counts']; label: string }[] = [
  { key: 'organizations', label: 'Organizations' },
  { key: 'callings', label: 'Callings' },
  { key: 'people', label: 'People' },
  { key: 'assignments', label: 'Current callings' },
  { key: 'assignees', label: 'Assignees' },
  { key: 'openCallings', label: 'Open callings' },
];

const FIELDS: { name: string; what: string }[] = [
  { name: 'format', what: 'Always "calling-tracker/v1".' },
  { name: 'organizations', what: 'Each has a name. Shown as the heading for its callings.' },
  { name: 'callings', what: 'Each has an organization (its key), a title, and "multiple": true when several people serve in it at once.' },
  { name: 'people', what: 'Each has a name, and notes if you want them.' },
  { name: 'assignments', what: 'Who serves where now: a person (their key), a calling (its key), and optionally since (YYYY-MM-DD).' },
  { name: 'assignees', what: 'Who can be made responsible for a step: a name and a group, "calling" (extends calls and sets apart) or "recording".' },
  { name: 'openCallings', what: 'Callings to place in Open callings: a calling (its key) and an optional note.' },
];

/** A small valid file with invented names, to start from. */
const EXAMPLE = {
  format: 'calling-tracker/v1',
  ward: 'Example Ward (invented names)',
  organizations: [
    { key: 'primary', name: 'Primary' },
    { key: 'music', name: 'Music' },
  ],
  callings: [
    { key: 'primary-president', organization: 'primary', title: 'Primary President' },
    { key: 'primary-teacher', organization: 'primary', title: 'Primary Teacher', multiple: true },
    { key: 'ward-organist', organization: 'music', title: 'Ward Organist' },
  ],
  people: [
    { key: 'ann-able', name: 'Ann Able', notes: 'Plays the piano' },
    { key: 'bea-birch', name: 'Bea Birch' },
    { key: 'cal-dorn', name: 'Cal Dorn' },
  ],
  assignments: [
    { person: 'bea-birch', calling: 'primary-president', since: '2024-03-10' },
    { person: 'cal-dorn', calling: 'primary-teacher' },
  ],
  assignees: [
    { key: 'bishop-hall', name: 'Bishop Hall', group: 'calling' },
    { key: 'clerk-lee', name: 'Clerk Lee', group: 'recording' },
  ],
  openCallings: [{ calling: 'ward-organist', note: 'Needed for Sunday services' }],
};

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function localDay() {
  const d = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const total = (plan: ImportPlan, what: 'add' | 'update' | 'same') => SECTIONS.reduce((n, sec) => n + plan.counts[sec.key][what], 0);
const things = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface Checked {
  source: string;
  /** The parsed file, kept to send again on confirm. Missing when it could not be read. */
  json?: unknown;
  plan?: ImportPlan;
  /** Problems found before the server saw the file (not JSON at all). */
  unreadable?: string;
}

export function TransferTab({ change, isAdmin }: TabProps) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pasted, setPasted] = useState('');
  const [checked, setChecked] = useState<Checked | null>(null);
  const [result, setResult] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async (source: string, text: string) => {
    setResult(null);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      setChecked({ source, unreadable: `This is not a JSON file the tracker can read (${err instanceof Error ? err.message : 'it could not be parsed'}).` });
      return;
    }
    setBusy(true);
    try {
      setChecked({ source, json, plan: await api<ImportPlan>('POST', 'import?dryRun=1', json) });
    } catch (err) {
      setChecked(null);
      toast.fail(err);
    }
    setBusy(false);
  };

  const confirm = async () => {
    if (!checked?.plan || checked.json === undefined) return;
    setBusy(true);
    let done: ImportPlan | null = null;
    const ok = await change(async () => {
      done = await api<ImportPlan>('POST', 'import', checked.json);
    });
    setBusy(false);
    if (!ok || !done) return;
    setResult(done);
    setChecked(null);
    setPasted('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const exportWard = async () => {
    setBusy(true);
    try {
      download(`ward-${localDay()}.json`, await api('GET', 'export'));
      toast.say('The ward file was downloaded.');
    } catch (err) {
      toast.fail(err);
    }
    setBusy(false);
  };

  const plan = checked?.plan;
  const problems = checked?.unreadable ? [checked.unreadable] : (plan?.errors ?? []);
  const changes = plan ? total(plan, 'add') + total(plan, 'update') : 0;

  return (
    <div className={s.pair}>
      <div className="stack" style={{ gap: 16 }}>
        {isAdmin ? (
          <section className="panel stack" style={{ gap: 14 }} aria-labelledby="import-head">
            <h3 id="import-head" className={s.step}>
              <span className={s.stepNumber}>1</span> Choose a ward file
            </h3>
            <div className="field">
              <label htmlFor="import-file">A .json file in the format described on this page</label>
              <input
                id="import-file"
                ref={fileRef}
                className={s.file}
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) await check(file.name, await file.text());
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="import-paste">Or paste the file’s text</label>
              <textarea id="import-paste" className={`input ${s.code}`} value={pasted} onChange={(e) => setPasted(e.target.value)} spellCheck={false} placeholder={'{ "format": "calling-tracker/v1", … }'} />
            </div>
            <div>
              <button type="button" className="btn" disabled={busy || !pasted.trim()} onClick={() => check('Pasted text', pasted)}>
                Check pasted text
              </button>
            </div>
            <p className="sub">Choosing a file only checks it and shows what it would do.</p>
          </section>
        ) : (
          <section className="panel stack" aria-labelledby="import-head">
            <h3 id="import-head">Import and export</h3>
            <p>Only an admin can import a ward file or export one. Ask an admin if the directory needs loading or backing up.</p>
          </section>
        )}

        {isAdmin && checked ? (
          <section className="panel stack" style={{ gap: 14 }} aria-labelledby="review-head" aria-live="polite">
            <h3 id="review-head" className={s.step}>
              <span className={s.stepNumber}>2</span> Review before saving
            </h3>
            <p className="sub">
              {checked.source}
              {plan?.ward ? ` · ${plan.ward}` : ''}
            </p>
            {problems.length ? (
              <div className="notice warn" role="alert">
                <span className={s.noticeIcon}>
                  <Icon name="alert" />
                </span>
                <div className="stack" style={{ gap: 6 }}>
                  <strong>
                    {things(problems.length, 'problem')} in this file. Nothing can be imported until {problems.length === 1 ? 'it is' : 'they are'} fixed.
                  </strong>
                  <ul className={s.bullets}>
                    {problems.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
            {plan && !checked.unreadable ? <Counts plan={plan} /> : null}
            {plan && plan.changes.length ? (
              <div className="stack" style={{ gap: 6 }}>
                <span className="label">What would change</span>
                <ul className={`${s.bullets} ${s.changes}`}>
                  {plan.changes.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
                {changes > plan.changes.length ? <p className="sub">Showing the first {plan.changes.length}.</p> : null}
              </div>
            ) : null}
            {plan && plan.ok && changes === 0 ? <p>Nothing would change. Everything in this file is already in the tracker.</p> : null}
            <p className="sub">Nothing is saved until you confirm. An import adds and updates; it never deletes.</p>
            <div className="row wrap">
              <button type="button" className="btn primary" onClick={confirm} disabled={busy || !plan?.ok || changes === 0}>
                {plan?.ok && changes > 0 ? `Import ${things(changes, 'change')}` : 'Import'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setChecked(null);
                  if (fileRef.current) fileRef.current.value = '';
                }}
              >
                Discard
              </button>
            </div>
          </section>
        ) : null}

        {result ? (
          <section className="panel stack" style={{ gap: 14 }} aria-labelledby="result-head" role="status">
            <h3 id="result-head" className={s.step}>
              <span className={s.stepNumber}>
                <Icon name="check" />
              </span>{' '}
              Imported
            </h3>
            <p>
              Saved: {total(result, 'add')} added, {total(result, 'update')} updated, {total(result, 'same')} already there.
            </p>
            <Counts plan={result} done />
          </section>
        ) : null}

        {isAdmin ? (
          <section className="panel stack" style={{ gap: 10 }} aria-labelledby="export-head">
            <h3 id="export-head">Export</h3>
            <p>Download the directory as one file in the same format: organizations, callings, people, who serves where, assignees and Open callings. Use it as a backup, or to move to another database.</p>
            <p className="sub">Changes in progress on the board are not part of the file.</p>
            <div>
              <button type="button" className="btn" onClick={exportWard} disabled={busy}>
                Export ward file
              </button>
            </div>
          </section>
        ) : null}
      </div>

      <section className="panel stack" style={{ gap: 12 }} aria-labelledby="format-head">
        <h3 id="format-head">The file format</h3>
        <p>One JSON file describes a ward. Every section is optional, so a file can hold only people, or only callings.</p>
        <dl className={s.fields}>
          {FIELDS.map((f) => (
            <div key={f.name}>
              <dt>
                <code>{f.name}</code>
              </dt>
              <dd>{f.what}</dd>
            </div>
          ))}
          <div>
            <dt>
              <code>key</code>
            </dt>
            <dd>
              A short, stable name you choose for each organization, calling, person and assignee, such as <code>ann-able</code>. Other sections point at things by key, and a second upload uses it to recognise what it has seen before: same key, the entry is updated; new key, a new entry is added. Leave it out and one is made from the name.
            </dd>
          </div>
        </dl>
        <div>
          <button type="button" className="btn" onClick={() => download('ward-example.json', EXAMPLE)}>
            Download an example
          </button>
        </div>
        <p className="sub">The example uses invented names. Importing the same file twice changes nothing the second time.</p>
        <div className="notice warn">
          <span className={s.noticeIcon}>
            <Icon name="link" />
          </span>
          <p>There is no connection to Church systems. Nothing is read from them or sent to them, and this app never asks for a Church account. Everything here is typed in or uploaded as a file you made.</p>
        </div>
      </section>
    </div>
  );
}

function Counts({ plan, done }: { plan: ImportPlan; done?: boolean }) {
  return (
    <table className={s.counts}>
      <caption className="visually-hidden">{done ? 'What was imported, by section' : 'What this file would do, by section'}</caption>
      <thead>
        <tr>
          <th scope="col">Section</th>
          <th scope="col">{done ? 'Added' : 'Add'}</th>
          <th scope="col">{done ? 'Updated' : 'Update'}</th>
          <th scope="col">Unchanged</th>
        </tr>
      </thead>
      <tbody>
        {SECTIONS.map((sec) => {
          const c = plan.counts[sec.key];
          return (
            <tr key={sec.key}>
              <th scope="row">{sec.label}</th>
              <td className={c.add ? s.strong : undefined}>{c.add}</td>
              <td className={c.update ? s.strong : undefined}>{c.update}</td>
              <td>{c.same}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
