# Task and note API

All dates use `YYYY-MM-DD`. The local task day changes at **01:00**: at 00:59
the service still uses the previous day's daily note, default task date, completion
date and relative rescheduling base. Daily-note creation uses Obsidian's built-in
template rendering.

Task titles are case-sensitive exact matches against the parsed titles returned
by the server. Markdown checkboxes, tags, date metadata and the custom
morning/night/important icons are excluded from titles. Whitespace is normalized.
All matching duplicates on the selected date are completed or moved together.

The original single-item request bodies remain supported. Creation and completion
also accept either a raw array or `{ "tasks": [...] }`. Note insertion accepts
a raw array or `{ "notes": [...] }`.

## Create tasks

`POST /create-scheduled-task`

```json
{
  "tasks": [
    { "task": "Call the dentist", "date": "2026-11-09", "tags": ["health"] },
    { "task": "Replace filter", "date": "2026-11-10", "tags": ["home"], "recurrence": "every month when done" }
  ]
}
```

Creates one checklist item per entry in `Master Task List.md`, using one CLI
prepend in input order. `#todo` is automatic. Tags may start with `#` and are
normalized to lowercase and deduplicated. Dates are optional for capture; omit
`date` to create an undated task. Regular completion still requires a due date.
"Scheduled" means a task with a due date in this personal workflow.

Optional `recurrence` accepts the Tasks-plugin rule text, for example
`every week`, `every 2 weeks on Monday`, or `every month when done`. The server
adds `🔁` before the rule and keeps the title separate. Supply a single-line rule
starting with `every`, without Markdown metadata. The full recurrence grammar is
interpreted by the Tasks plugin on completion. Legacy rules embedded directly in
`task` still work; do not combine an embedded rule with the `recurrence` field.

## Complete tasks

`POST /complete-task`

```json
{
  "tasks": [
    { "title": "Call the dentist", "date": "2026-11-09", "type": "tasksToday" },
    { "title": "Milk", "type": "grocery" },
    { "title": "Bread", "type": "grocery" }
  ]
}
```

Allowed types are `tasksToday` (master list), `tasksDailies`, `tasksHabits`,
`calendar` (current task-day note), and `grocery`/`shopping`
(`Shopping/Super.md`). Unknown types return HTTP 400.

For regular tasks, the due date must match; omitting it defaults to the current
task date. For shopping, omit `date` to match the exact title regardless of a due
date, including undated checklist items. Calendar tasks match the exact message
without its time range. Completed items are excluded. Every matching duplicate
is completed, and each recurring occurrence gets its next copy.

Master-list, daily and habit tasks tagged `#todo` use the installed Tasks plugin's
`executeToggleTaskDoneCommand` API for both normal and recurring tasks. One CLI
`eval` invocation transforms all selected lines across the batch. The server
then saves each affected file once. Obsidian and the Tasks plugin must be
available; a plugin/CLI failure aborts the batch before any file is written.
The server normalizes the case of `#todo` before passing lines to the plugin's
case-sensitive global filter. Shopping, calendar and other plain checklists keep
their existing checkbox/date behavior.

The plugin receives the server's effective task-day clock while synchronously
generating replacements, then its clock is immediately restored. This preserves
the 01:00 cutoff for completion dates and recurrence rules ending in `when done`.

The batch is validated and all selections are resolved before writing any files.
Each affected file is read and written once. A missing selection returns 404
without committing any file. Separate files are not a transaction: an I/O failure
while saving later files reports `completedFiles` and `failedFile`.

## Insert note or shopping content

`POST /prepend-note`

```json
{
  "notes": [
    { "file": "ideas", "textLine": ["- First idea", "- Second idea"] },
    { "file": "grocery", "textLine": ["- [ ] Milk", "- [ ] Bread"], "position": "append" }
  ]
}
```

`file` is `ideas` or `grocery`. `textLine` accepts a string or an array of strings.
Content is preserved as supplied; include bullet/checkbox syntax when desired.
`position` defaults to `prepend`; `append` is also supported. Entries are grouped
by file and position, preserving input order within each group. CLI prepend
inserts after frontmatter. All entries are validated before running CLI commands.
If a later group fails, the error reports the completed groups.

## Reschedule tasks

`POST /move-task-forward`

```json
{
  "tasks": [
    { "text": "Call the dentist", "date": "2026-11-09" },
    { "text": "Buy milk", "date": "2026-11-10" }
  ],
  "daysFromToday": 3
}
```

Matches exact parsed titles and due dates. Completed tasks, undated lines and
examples inside fenced code/frontmatter are excluded. `daysFromToday` is an
integer relative to the current task day. The existing 1/7/30-day button requests
keep the same behavior: today plus that many days, rather than the task's old due
date plus that many days. The response identifies updated tasks and skipped selections.

Alternatively, replace `daysFromToday` with `targetDate`:

```json
{
  "tasks": [{ "text": "Call the dentist", "date": "2026-11-09" }],
  "targetDate": "2026-11-21"
}
```

`targetDate` must be a valid `YYYY-MM-DD` date. Send either option; supplying
both, including `daysFromToday: 0`, returns HTTP 400. Omitting both preserves
the existing default of moving tasks to the current task day.

`POST /expired-task` accepts the same target choices:
`{ "daysFromToday": 7 }` or `{ "targetDate": "2026-11-21" }`. It selects pending
overdue tasks and today's tasks past their morning/work cutoffs. Future-dated
and undated tasks are never selected merely because they have those tags.

## Results and failures

Successful mutations return a message, `updatedTasks` and `changedCount`.
The count is the actual number of changed task lines or inserted entries; duplicate
matches count separately. Each `textLine` string counts as one entry, including
when it contains multiple lines. Rescheduling also returns `skippedTasks`.
`POST /create-daily` returns `dailyNote: { path, created }` and opens that note.

Failures return JSON `{ "error": "...", "details": ... }` with a non-success
HTTP status: 400 for invalid input, 404 for unresolved completion selections,
502 for CLI/plugin failures, or 500 for
other server/I/O errors. The CLI wrapper also detects printed `Error:` responses
when Obsidian exits with code zero. No automatic retries are added.

CLI commands explicitly target `Synced Vault`. Set `OBSIDIAN_VAULT` or
`OBSIDIAN_CLI_PATH` in the service environment to override the vault name or
executable. The installed CLI was verified to support prepend, append and eval.
Completion now delegates task transformations to the Tasks API. Completion and
rescheduling still save files through the filesystem; migrating persistence to
`Vault.process()` is separate work.
