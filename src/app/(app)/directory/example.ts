// The file behind "Download an example" on the Import and export tab: small, valid, invented names only.
// tests/transfer.test.ts imports it, so it cannot drift from the format.
export const EXAMPLE = {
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
