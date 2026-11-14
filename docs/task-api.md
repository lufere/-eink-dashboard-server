# Task and note API

For implementation in a separate MCP repository, also use the
[MCP server handoff](mcp-server-handoff.md). Copy it together with this API contract
and the [deferred improvements](deferred-public-release-improvements.md).

All dates use `YYYY-MM-DD`. The local task day changes at **01:00**: at 00:59
the service still uses the previous day's daily note, default task date, completion
date and relative rescheduling base. Daily-note creation uses Obsidian's built-in
template rendering.

Task titles are case-sensitive exact matches against the parsed titles returned
by the server. Markdown checkboxes, tags, date metadata and the custom
morning/night/important icons are excluded from titles. Whitespace is normalized.
All matching duplicates on the selected date are completed, moved or deleted
together.

The original single-item request bodies remain supported. Creation and completion
also accept either a raw array or `{ "tasks": [...] }`, as do deletion and backlog
moves. Note insertion accepts a raw array or `{ "notes": [...] }`.

## Find tasks

`POST /find-tasks` is read-only. The reusable `findTasks(filters)` function in
`src/services/find-tasks.ts` is ready to be exposed as the MCP `find_tasks` tool
when the MCP server is added. It uses the existing Markdown parser, without CLI
task discovery or dashboard/quote side effects.

```json
{
  "query": "dentist",
  "destinations": ["master"],
  "tags": ["health"],
  "dueFrom": "2026-11-01",
  "dueTo": "2026-11-30",
  "completed": false
}
```

All filters are optional and combine with AND:

| Field | Behavior |
| --- | --- |
| `query` | Case-insensitive substring of the task title; whitespace is normalized. |
| `destinations` | Any of `master`, `daily`, `shopping`; defaults to all three. |
| `tags` | All requested tags must match. Case and a leading `#` are ignored. A parent such as `home` also matches `home/shopping`. |
| `dueFrom`, `dueTo` | Inclusive due-date bounds in `YYYY-MM-DD`; undated tasks are excluded when either bound is supplied. |
| `completed` | Omitted/`false`: incomplete tasks. `true`: completed tasks. `null`: both. |

`master` searches the whole master task list, including future, overdue and
undated entries. `daily` searches the current task-day note, including habits and
calendar entries; it does not scan historical daily notes. `shopping` searches
the configured shopping list. A daily note that has not been created is treated
as empty; permission and other I/O errors are returned normally.

The response contains `tasks`, `count`, `taskDate` (using the 01:00 cutoff) and
the server's local `timezone`. Each task includes its exact `title`, due `date`
(empty string when absent), completion `type`, `destination`, vault-relative
`file`, `tags` and `completed` status. Recurring tasks also include `recurrence`;
calendar entries include `start` and `end`, with their message as the title.
Duplicates are preserved and all matches are returned, in destination/file order.
Frontmatter, fenced examples and non-task lines are excluded.

Use returned `{ title, date, type }` values for `/complete-task`; for a master-list
reschedule use `{ text: title, date }`. The search can match partial text while
mutations retain exact matching. No task IDs or additional confirmation step
are introduced.

## Available creation tags

`GET /task-tags` is read-only. Returns
`{ tags: [{ tag, description, aliases, existing }], count, taskDate, timezone }`.
Tags have no leading `#`. The catalog reads only master-list checklist tasks,
including completed and undated entries, while ignoring frontmatter, fenced
examples and prose. It returns no task titles. A read failure is an error rather
than an incomplete catalog.

The canonical choices are always available:

| Tag | Creation guidance |
| --- | --- |
| `important` | Urgent, important, critical or ASAP, including Spanish equivalents such as urgente/importante/crítico. |
| `blocker` | This task blocks others; prefer explicit blocker/bloqueante or a clearly stated dependency. Being blocked is different from being a blocker. |
| `bl` | Explicit backlog request only; omit the date. No date alone does not imply backlog. |
| `morning` | Explicit morning period such as por la mañana; bare mañana meaning tomorrow is only a date instruction. |
| `work` | Stated work/professional context, not ordinary household work. |

Existing eligible custom tags are also returned. Reuse a semantic equivalent
before introducing a new tag. Known aliases are folded into the canonical
choices instead of advertised as separate tags. `existing` indicates that the
canonical name or an equivalent alias was observed. Internal/automatic tags,
common size-tag families and the excluded daily-note tags are omitted from
this creation catalog. The current 01:00 task-day/date context is returned so
the MCP can resolve relative creation dates without also fetching task titles.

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
normalized to lowercase and deduplicated. Common canonical aliases are resolved
before saving: for example `urgente`/`critical` become `important`, `bloqueante`
becomes `blocker`, `backlog` becomes `bl`, `matutina` becomes `morning`, and
`laboral` becomes `work`. Arbitrary custom-tag semantics are resolved by the MCP
model using `/task-tags`; the backend does not infer them from the task title or
rewrite existing notes. Other existing HTTP clients can still supply their own
valid tags. Dates are optional for capture; omit
`date` to create an undated task. Complete undated master-list tasks by explicitly sending `date: ""`.
"Scheduled" means a task with a due date in this personal workflow.

The MCP reads `/task-tags` before creation, prefers offered semantic equivalents,
and excludes size/daily-note tags from its suggested choices. It validates that
explicit backlog tasks are undated. The direct HTTP endpoint retains its prior
date/tag validation contract for existing clients. Untagged, undated capture
adds only `#todo`, without automatically adding `#bl`.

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
(the shopping note configured in `FILE_PATHS.grocery`). The existing frontend
names `daily` (alias for
`tasksDailies`) and `optional` (alias for `tasksHabits`) are also supported.
Unknown types return HTTP 400. Responses preserve the submitted type name.

For regular tasks, the due date must match; omitting it defaults to the current
task date. For undated master-list tasks, explicitly send `date: ""` with
`type: "tasksToday"`; this matches only undated tasks with the exact title and
does not assign a due date. For shopping, omit `date` to match the exact title regardless of a due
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
    { "file": "ideas", "textLine": ["First idea", "Second idea"] },
    { "file": "grocery", "textLine": ["Milk", "Bread"], "position": "append" }
  ]
}
```

Use `file: "ideas"` or `file: "grocery"` for these destinations. `textLine`
accepts a string or an array of strings. For both destinations, plain text and
ordinary list items are converted to Markdown checklist items: `Milk` and
`- Milk` both become `- [ ] Milk`. Existing checklist items are preserved,
including their checkbox state, indentation and blockquote prefix, without
adding a second checkbox. Each nonblank line of a multiline string is formatted
separately; blank separators remain. Other item text and metadata are preserved.
No `#todo` tag or date is automatically added. Response `textLine` values contain
the formatted content sent to Obsidian; `changedCount` still counts supplied
strings rather than physical lines within a string.
`position` defaults to `prepend`; `append` is also supported. Entries are grouped
by file and position, preserving input order within each group. CLI prepend
inserts after frontmatter. All entries are validated before running CLI commands.
If a later group fails, the error reports the completed groups.

## Categorized plans with my girlfriend

`POST /girlfriend-ideas` appends unchecked checklist items under one existing
H2 heading in the note configured by `FILE_PATHS.girlfriend`.

```json
{
  "type": "activity",
  "items": ["Take painting classes", "Visit the new bowling alley"]
}
```

`type` is required and case-insensitive. Use the same type when reading:

| type | Heading | Meaning |
| --- | --- | --- |
| `restaurant` | `## Restaurant` | A restaurant or dining venue to visit together. |
| `activity` | `## Activity` | An activity or local place/event: painting classes, a local music festival, a new bowling alley. |
| `travel` | `## Travel` | A trip or place to travel to. |
| `other` | `## Other` | Plans that do not fit the other three categories. |

`items` accepts a non-empty string or an array of non-empty single-line strings.
The full input is validated before reading or writing. Plain text and ordinary
bullets become checklists; existing checkbox prefixes are not duplicated and
new entries are always unchecked. No tags or date metadata are added. Items
append in input order at the end of the selected section, before the next H1/H2
and before its trailing blank separators. Other sections and existing content
are preserved, including line endings. Repeated ideas remain separate items.
The response is `{ message, type, items: [{ title, markdown }], changedCount }`.

`GET /girlfriend-ideas?type=activity` returns
`{ type, items: [{ title, markdown }], count }`. Only unchecked checklist items
in that category are returned, in file order; checked `[x]`/`[X]` items, ordinary
prose, frontmatter and fenced examples are excluded. Nested subheadings remain
part of their parent category. An empty category returns HTTP 200 with an empty
array. `title` is the shared parser's canonical title, while `markdown` retains
the item's original line and metadata.

`PATCH /girlfriend-ideas` also completes ideas when sent
`{ "task": "Painting classes", "type": "activity", "completed": true }`.
Use the exact GET title and current category. Every exact unchecked duplicate
in that category is checked, preserving its Markdown, metadata and line endings.
It returns `{ message, type, items: [{ title, markdown }], changedCount }`.
Missing/already completed selections return 404. `completed` must be `true`
and cannot be combined with `targetType`; invalid requests return 400.

`PATCH /girlfriend-ideas` reclassifies an existing unchecked idea:

```json
{
  "task": "Painting classes",
  "type": "other",
  "targetType": "activity"
}
```

`task` is the case-sensitive exact parsed `title` returned by the category GET,
not a substring or the full Markdown line. `type` identifies the source category;
`targetType` identifies the destination. Both category names are case-insensitive
and use the same four values as GET/POST. The server removes every matching
unchecked task line in the source category and appends those original lines at
the end of the destination category, preserving Markdown and metadata. Checked
items, similar titles and matching titles in other categories stay unchanged.
The file is read once and saved once after both headings and the selection have
been resolved. Missing tasks/headings return 404, duplicate headings return 409,
and invalid fields return 400, without writing a partial move. Equal source and
target categories succeed with zero changes after verifying the task exists.

Returns `{ message, type, previousType, items: [{ title, markdown }], changedCount }`.
`type` in this response is the destination, `previousType` is the source, and
`changedCount` counts the moved lines. A zero-change response has `items: []`.

```bash
curl -X PATCH http://localhost:3000/girlfriend-ideas \
  -H 'Content-Type: application/json' \
  -d '{"task":"Painting classes","type":"other","targetType":"activity"}'
```

The caller/MCP model classifies the utterance into `type`; the HTTP server does
not infer a category from the item text. Invalid or missing type/items return
400. A missing note or matching heading returns 404; duplicate matching category
headings return 409. Read/write errors return 500. None of these endpoints creates
headings, falls back silently to Other, or accesses any other note. Persistence
uses the filesystem, like task rescheduling, and does not require the CLI.

```bash
curl -X POST http://localhost:3000/girlfriend-ideas \
  -H 'Content-Type: application/json' \
  -d '{"type":"activity","items":["Take painting classes"]}'

curl 'http://localhost:3000/girlfriend-ideas?type=activity'
```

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

Matches exact parsed titles and original due dates. Completed tasks and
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

To schedule an undated/backlog task, pass its returned empty `date`:

```json
{
  "tasks": [{ "text": "Buy milk", "date": "" }],
  "targetDate": "2026-11-21"
}
```

The server adds the due date and removes any standalone `#bl` tag
(case-insensitive). Other tags, recurrence rules and checklist formatting are
preserved; nested tags such as `#bl/shopping` remain. `daysFromToday` and the
default current task day work for undated tasks too. A single batch can contain
both dated and undated tasks. All exact undated duplicates are scheduled
together; returned `previousDate` is `""` for those tasks. Scheduling also removes
`#bl` from already-dated selections, even when the target date is unchanged.
An undated task does not need a `#bl` tag to be scheduled.

`POST /expired-task` accepts the same target choices:
`{ "daysFromToday": 7 }` or `{ "targetDate": "2026-11-21" }`. It selects pending
overdue tasks and today's tasks past their morning/work cutoffs. Future-dated
and undated tasks are never selected merely because they have those tags.

## Delete tasks

`POST /delete-task`

```json
{
  "tasks": [
    { "title": "Call the dentist", "date": "2026-11-12" },
    { "title": "Unused idea", "date": "" }
  ]
}
```

Deletes matching task lines from `Master Task List.md` only. Supply the exact
parsed `title` and original `date` returned by search or the dashboard. `date`
is required; use `""` to select an undated task. Completed tasks can also be
deleted. All exact duplicates with that title and date are removed, while other
titles/dates, surrounding content and any child lines remain unchanged. This
does not complete a task or generate its next recurring occurrence.

Single objects and raw arrays are also accepted. Optional `type` must be
`tasksToday`; daily-note, shopping and unknown types return HTTP 400. There is
no configurable file path: this endpoint never reads or modifies daily notes.

Returns `updatedTasks: [{ title, date }]` describing the removed lines and
`changedCount`. All selections must resolve before saving; any missing selection
returns HTTP 404 with `details.missingTasks`, leaving the file unchanged.

## Move tasks to backlog

`POST /move-task-backlog`

```json
{
  "tasks": [
    { "title": "Call the dentist", "date": "2026-11-12" },
    { "title": "Unclassified task", "date": "" }
  ]
}
```

Selects incomplete tasks in `Master Task List.md` using exact parsed title and
original due date. Removes the `📅 YYYY-MM-DD` metadata and adds `#bl` if that
standalone tag is absent (case-insensitive). Other tags, recurrence rules,
checkbox formatting and other metadata are preserved. The task stays in place
in the file and becomes undated. Existing `#bl/shopping` does not replace the
standalone `#bl` tag. Completed tasks cannot be moved. An undated task selected
with `date: ""` receives the tag without needing a due date first. A task already
undated and tagged `#bl` succeeds without changing or rewriting it.

Supports the same single/batch request formats and optional `type: "tasksToday"`
as deletion. `date` is required: supply the original valid `YYYY-MM-DD` date or
`""` for an undated task. Dated and undated tasks can share a batch. All matching
duplicates move together. Missing selections return HTTP 404 with
`details.missingTasks` without saving a partial batch.

Returns `updatedTasks: [{ title, date: "", previousDate, tags }]` and
`changedCount`. Only changed lines appear in `updatedTasks` and count toward
`changedCount`; an already-backlogged task contributes zero. `previousDate` is
`""` when moving an undated task. Neither endpoint requires the Obsidian CLI or
Tasks plugin; both read and save the master list directly.

## Results and failures

Successful mutations return a message, `updatedTasks` and `changedCount`.
The count is the actual number of changed task lines or inserted entries; duplicate
matches count separately. Each `textLine` string counts as one entry, including
when it contains multiple lines. Rescheduling also returns `skippedTasks`.
`POST /create-daily` returns `dailyNote: { path, created }` and opens that note.

Failures return JSON `{ "error": "...", "details": ... }` with a non-success
HTTP status: 400 for invalid input, 404 for unresolved completion/deletion/backlog
selections, 502 for CLI/plugin failures, or 500 for other server/I/O errors.
The CLI wrapper also detects printed `Error:` responses
when Obsidian exits with code zero. No automatic retries are added.

CLI commands explicitly target `Synced Vault`. Set `OBSIDIAN_VAULT` or
`OBSIDIAN_CLI_PATH` in the service environment to override the vault name or
executable. The installed CLI was verified to support prepend, append and eval.
Completion now delegates task transformations to the Tasks API. Completion and
rescheduling still save files through the filesystem; migrating persistence to
`Vault.process()` is separate work.
