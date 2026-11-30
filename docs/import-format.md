# Ward file format (`calling-tracker/v1`)

One JSON file describes a ward's directory: its organizations, callings, people, who serves where, and who can be made responsible for a step. Upload it under **Directory → Import**, or build the same thing by hand on the Directory screens. Nothing is read from any Church system.

A complete example with invented people is in [`data/sample-ward.json`](../data/sample-ward.json).

## Shape

```json
{
  "format": "calling-tracker/v1",
  "ward": "Maple Grove Ward",
  "organizations": [{ "key": "primary", "name": "Primary" }],
  "callings": [
    { "key": "primary-president", "organization": "primary", "title": "Primary President" },
    { "key": "primary-teacher", "organization": "primary", "title": "Primary Teacher", "multiple": true }
  ],
  "people": [
    { "key": "ann-able", "name": "Ann Able", "notes": "" },
    { "key": "bea-birch", "name": "Bea Birch" }
  ],
  "assignments": [
    { "person": "bea-birch", "calling": "primary-president", "since": "2024-03-10" }
  ],
  "assignees": [
    { "key": "bishop-hall", "name": "Bishop Hall", "group": "calling" },
    { "key": "clerk-lee", "name": "Clerk Lee", "group": "recording" }
  ],
  "openCallings": [{ "calling": "primary-teacher", "note": "One more for the oldest class" }]
}
```

## Fields

| Section | Field | Required | Meaning |
|---|---|---|---|
| top | `format` | yes | Must be `calling-tracker/v1`. |
| top | `ward` | no | A label for your own reference. |
| `organizations` | `name` | yes | Shown as the group heading for its callings. |
| `callings` | `organization` | yes | The organization's `key` (or its exact name). |
| `callings` | `title` | yes | The calling as you want it shown. |
| `callings` | `multiple` | no | `true` when several people serve in it at once (teachers, ward missionaries). Default `false`. |
| `people` | `name` | yes | The name as you want it shown. |
| `people` | `notes` | no | Free text kept on the person's record. |
| `assignments` | `person`, `calling` | yes | Keys of a person and a calling in this file: this person serves in this calling now. |
| `assignments` | `since` | no | `YYYY-MM-DD`. |
| `assignees` | `name`, `group` | yes | `group` is `calling` (extends calls and sets apart) or `recording`. |
| `openCallings` | `calling` | yes | Key of a calling to place in Open callings. |

Every section is optional; an empty list is the same as leaving it out.

## Keys

Each organization, calling, person and assignee has a `key`: a short, stable name of your choosing, unique within its section. Keys are how the file refers to things (`assignments` name people and callings by key) and how a second upload recognises what it has seen before.

- If you leave `key` out, one is made from the name (`"Ann Able"` becomes `ann-able`; a calling uses its organization and title). Two people with the same name therefore need explicit keys.
- Changing a name while keeping its key renames it. Changing the key creates a new entry.

## What an upload does

- **Preview first.** The app shows what would be added, updated and left alone, and saves nothing until you confirm.
- **Adds and updates only.** Entries in the file are added or updated by key. Entries not in the file are left alone; nothing is deleted.
- **Current callings are added, never ended.** If the file says someone serves in a calling and the tracker does not know it, it is recorded. A calling someone no longer holds is ended on the Directory screen or by moving a release through the board.
- **Uploading the same file twice changes nothing** the second time.
- **Problems stop the whole upload.** Unknown references, duplicate keys, or two people in a calling not marked `multiple` are listed with the item at fault, and nothing is saved.

## Export

**Directory → Export** downloads the current directory in this same format. Use it as a backup, or to move to another database. Changes in progress on the board are not part of the file.
