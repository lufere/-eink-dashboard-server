# MCP server handoff

Build a separate MCP server for a personal Obsidian task system, used by a Pebble
Index 01 ring. This document describes the adapter to build; the existing backend
already implements the task operations.

Copy these three files together into the new repository:

- This handoff: MCP architecture, tool mappings and user preferences.
- [Task API](task-api.md): current HTTP request and response contract.
- [Deferred improvements](deferred-public-release-improvements.md): accepted
  limitations outside the current personal-use scope, not an implementation backlog.

The examples below are synthetic. File paths and dates illustrate the response
shapes, not live tasks. Treat backend `message` and `file` values as display data,
not identifiers or values to reconstruct.

## Architecture and configuration

Use this flow:

```text
Index 01 / Pebble app → HTTP MCP server → existing task API on the Mac → Obsidian vault
```

Implement an HTTP adapter. Do not import files from this repository into the new
repository, copy its Markdown parsing, invoke Obsidian CLI yourself, or directly
modify the vault. References to reusable TypeScript functions in the API document
describe this backend's implementation; use its HTTP endpoints across repositories.
The existing backend has no MCP transport or registered MCP tools.

Proposed configuration to implement in the new repository:

| Variable | Purpose |
| --- | --- |
| `EINK_API_BASE_URL` | Backend origin, for example `http://127.0.0.1:3000` when the MCP process runs on this Mac. |
| `MCP_HOST`, `MCP_PORT` | MCP listener address and port; choose a port other than the backend's 3000. |
| `MCP_AUTH_TOKEN` | Secret used to validate incoming MCP `Authorization: Bearer …` headers. Keep it outside source control. |
| `EINK_API_TIMEOUT_MS` | Configurable backend timeout; allow for CLI operations, which have a 30-second timeout per invocation, and batched insertion calls. |

These are proposed adapter settings, not environment variables already supported
by the backend. The backend currently does not require an authorization header.
Authenticate the MCP endpoint and keep the backend reachable through the intended
local/private connection rather than exposing its unauthenticated port publicly.

`localhost` always means the machine running the caller. If the MCP server is
hosted elsewhere, `127.0.0.1:3000` will not reach the user's Mac; configure a
working private/network route. The phone also needs a reachable MCP URL rather
than its own localhost. Hosting or tunnel selection remains a deployment choice.

The backend starts at Mac login through launchd. The Mac must be awake and the
backend available. Obsidian/CLI and the Tasks plugin are required for operations
that use them; the backend handles those dependencies and reports failures.

## Pebble compatibility

Use HTTP MCP, preferably Streamable HTTP, with a matching transport selected in
the Pebble app. SSE is also supported. Serve all tools in one `tools/list` page.
Use a static `Authorization` header; Pebble does not support OAuth here. Use HTTPS
outside the same local network. Remote tools run with a cloud model. Put standing
usage guidance in MCP initialization `instructions`; argument-free prompts are
optional. These requirements come from the [Pebble MCP documentation](https://developer.repebble.com/index-01/mcp/).

Do not assume the Pebble client supplies recording timestamps or serializes tool
calls; those behaviors have not been verified for this integration.

## Tool definitions and HTTP mappings

Use structured tool inputs with clear descriptions and validated arrays. All
task search and most backend mutations use POST with `Content-Type: application/json`;
Tag discovery uses GET. Girlfriend category reads use GET with a `type` query parameter and reclassification
uses PATCH with a JSON body. Preserve
batching: one tool call should normally issue one backend mutation request, not
one write request per item.

| MCP tool | Tool input | Backend request |
| --- | --- | --- |
| `find_tasks` | Optional `query`, `destinations`, `tags`, `dueFrom`, `dueTo`, `completed` | `/find-tasks`; forward filters unchanged. |
| `get_task_tags` | No arguments | GET `/task-tags`; returns eligible existing tags, canonical meanings/aliases and current taskDate/timezone, without task titles. |
| `create_tasks` | `tasks: [{ task, date?, tags?, recurrence? }]` | `/create-scheduled-task`; forward `{ tasks }`. |
| `complete_tasks` | `tasks: [{ title, type, date? }]` | `/complete-task`; forward `{ tasks }` using search results. |
| `reschedule_tasks` | `tasks: [{ text, date }]`, optional `daysFromToday` or `targetDate` | `/move-task-forward`; forward these fields. Master-list tasks only. `date: ""` schedules an undated/backlog task and removes standalone `#bl`. |
| `delete_tasks` | `tasks: [{ title, date }]` | `/delete-task`; forward `{ tasks }`. Master-list tasks only; `date: ""` selects undated tasks. |
| `move_tasks_to_backlog` | `tasks: [{ title, date }]` | `/move-task-backlog`; forward `{ tasks }`. Pending master-list tasks only; removes any due date and ensures `#bl`. `date: ""` selects an undated task. Already-backlogged tasks succeed with no change. |
| `add_shopping_items` | `items: string[]`, optional `position: "prepend" or "append"` | `/prepend-note` with `{ notes: [{ file: "grocery", textLine: items, position }] }`; backend creates checklist items. |
| `add_ideas` | `items: string[]`, optional `position: "prepend" or "append"` | `/prepend-note` with `{ notes: [{ file: "ideas", textLine: items, position }] }`; backend creates checklist items. |
| `add_girlfriend_ideas` | `type: "restaurant" or "activity" or "travel" or "other"`, `items: string[]` | POST `/girlfriend-ideas`; forward `{ type, items }`. Appends unchecked items under the category's H2 heading. |
| `get_girlfriend_ideas` | Same required `type` enum | GET `/girlfriend-ideas?type=...`; returns only unchecked items from that category. |
| `reclassify_girlfriend_idea` | `task: string`, source `type`, `targetType` (same category enum) | PATCH `/girlfriend-ideas`; forward these fields. Moves exact unchecked matches from the source to the target category. |
| `rollover_expired_tasks` (optional) | Optional `daysFromToday` or `targetDate` | `/expired-task`; affects all pending expired tasks, not an explicitly selected subset. |

Mark `find_tasks`, `get_task_tags` and `get_girlfriend_ideas` read-only. All other tools mutate data. Do not promise mutation
idempotency or add automatic mutation retries. Tool descriptions should explain
their scope, especially the all-expired operation. Use valid MCP input schemas
and preserve `false` and `null` filter values. Return backend JSON as structured
content and a JSON text content block for client compatibility. See the
[MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

Do not expose bitmap/screenshot, upload, UUID, quote, NFC or dashboard endpoints
in the initial MCP tool set. Daily-note creation also does not need a tool for the
initial ring workflows. Those endpoints can remain available to existing clients.

## Destination names and list formatting

The API uses different names in search, completion and note insertion:

| User destination | Search `destinations` value | Completion `type` | Note-insertion `file` |
| --- | --- | --- | --- |
| Master task list | `master` | `tasksToday`, including future tasks | Not applicable; use task creation. |
| Current daily note | `daily` | Reuse returned `tasksDailies`, `tasksHabits` or `calendar`. | Not exposed by `/prepend-note`. |
| Shopping list | `shopping` | `grocery` (`shopping` is also accepted). | `grocery` |
| Ideas list | Not a task-search destination. | Not a task-completion destination. | `ideas` |

For the two list-addition tools, accept plain-text items and forward them to the
backend. It creates checklist items for both destinations: shopping `Milk`
becomes `- [ ] Milk`, and an idea `Learn Spanish` becomes `- [ ] Learn Spanish`.
Preserve quantities, units, accents and the user's wording. Keep separate spoken
items as separate array entries. Use the backend's default `prepend` unless a
position is supplied. Do not add `#todo` or dates to shopping/ideas automatically.
The underlying note endpoint also converts ordinary bullet/numbered list items
to checklists and preserves existing checklist items without double-prefixing.
Use its returned `textLine` values as the actual inserted Markdown.

## Voice behavior and task selection

- Before each new `create_tasks` batch, call `get_task_tags` and reuse offered
  tags by meaning, rather than copying a spoken label into a new tag. For
  example, "con etiqueta urgente" uses `important`, including when an old
  note already contains the legacy `urgente` alias. If the catalog offers
  `car`, prefer it for "etiqueta coche". Only introduce a distinct new tag
  if explicitly requested and no offered tag fits. Do not invent tags for
  ordinary unclassified capture.
- The canonical meanings are `important` for urgent/important/critical/ASAP,
  `blocker` for a task that blocks other work (prefer explicit blocker language),
  `bl` only for an explicit backlog request, `morning` for an explicit morning
  period and `work` for stated professional/work context. A task being blocked
  is not itself necessarily a blocker. Bare Spanish "mañana" meaning tomorrow
  is a date, not a `morning` tag. Do not infer `bl` from a missing date; explicit
  backlog capture omits date. MCP creation validation rejects dated backlog tasks.
  The catalog hides out-of-scope size, internal and daily-note tag families;
  do not advertise them as creation choices. The backend canonicalizes common
  aliases as a fallback while preserving custom tags and other HTTP clients.
  Use the catalog's fresh `taskDate` and `timezone` to resolve creation dates.

- Plans involving the user's girlfriend/partner go to the dedicated
  `add_girlfriend_ideas` tool, rather than the general ideas note. Choose the
  category by the intent: `restaurant` for a dining venue, `activity` for a shared
  activity or local place/event (painting classes, an upcoming local music
  festival, a new bowling alley), `travel` for a trip/destination, and `other`
  only when none of those categories fits. For new restaurant captures, retain
  the venue name and meaningful identifying details rather than redundant intent
  or category wording: "quiero visitar el restaurante maderas con mi novia"
  becomes `{ "type": "restaurant", "items": ["Maderas"] }`. Keep official
  names, accents and branch/location qualifiers intact; do not remove words
  that belong to the actual name, translate it or invent details. If no name is
  given, keep the identifying description. Other categories retain their action
  and details. Reclassification must still use the exact existing title.
  Include this rule in initialization instructions, the capture tool description
  and the `items` field description. This is model guidance; the backend stores
  the supplied text. Preserve the remaining user wording and
  group same-category ideas into one call. Split mixed categories into separate
  calls. Clear requests need no routine confirmation or preliminary search.
- Use `get_girlfriend_ideas` for requests such as "which restaurants do we want
  to visit?" or "what could I do locally with my girlfriend?". Supply the type
  inferred from intent. Read once per category if the user requests several.
  The tool returns `{ type, items: [{ title, markdown }], count }`; it is not
  part of `find_tasks` and there is no completion tool for this note yet.
  After an uncertain capture response, read the same category before deciding
  whether anything needs repeating; never retry additions automatically.
- Correct a Girlfriend idea's category with `reclassify_girlfriend_idea`.
  Read its source category and reuse the exact returned `title` as `task`.
  `type` is the current category and `targetType` is the corrected category.
  No task ID or routine confirmation step is needed. All exact unchecked
  duplicates in that source category move together; checked items remain.
  Report actual `changedCount`, including zero when the item is already in the
  target category. After an uncertain move, read both source and target categories
  before deciding what happened; do not automatically repeat the mutation.

- Search existing tasks before completion or selected-task rescheduling. Search
  supports partial, case-insensitive title text; mutations require exact titles
  and dates. Use returned values, including their original casing and accents.
- For completion, forward `{ title, date, type }`. For master-list rescheduling,
  forward `{ text: title, date }` plus the target. Never send the new due date in
  place of the original selection date.
- To schedule a backlog task, use its returned `date: ""` with the same
  `reschedule_tasks` tool. The backend adds the chosen due date and removes
  standalone `#bl`, preserving other tags and recurrence. Dated and undated
  selections can share a batch; `daysFromToday` still supports the 1/7/30 buttons.
- Exact duplicate titles on the same date should all be affected. The backend
  already does this. Task IDs and an extra routine confirmation step are not wanted.
- Distinct matches such as `Buy milk` and `Buy milk chocolate` are different tasks.
  Use the utterance to select the intended result. If it is genuinely unresolved,
  report the candidates or ask a short clarification instead of modifying both.
- Regular task completion requires a due date. Shopping and calendar entries are
  supported exceptions. An empty shopping date returned by search is valid for
  shopping completion; do not invent a date for it.
- "Scheduled task" means a task with a due date in this personal workflow. Use
  `date` and optional `recurrence`; separate start/scheduled date fields are not needed.
- Convert spoken recurrence into Tasks-compatible rule text, for example
  `every month when done`, in `recurrence`. Let the backend insert `🔁`; do not also
  embed the recurrence in `task`.
- Use a selected-task batch for filtered subsets such as "overdue home tasks".
  `/expired-task` has no tag/destination filters and rolls over all expired master
  tasks, including today's tasks past their morning/work cutoffs.

Examples of orchestration:

- "Complete the dentist task": find matching incomplete tasks, choose the exact
  result, then call `complete_tasks`.
- "Move X and Y to Saturday": find both exact titles/current dates, resolve the
  target date, then send one `reschedule_tasks` batch.
- "Bring the upcoming insurance task forward to today": search future master
  tasks, then reschedule with `targetDate` equal to the backend task day.
- "Add two liters of milk and eggs to shopping": submit `items` containing
  `2 liters of milk` and `eggs`, formatted as two checkbox lines.

## Dates and recurring-task rescheduling

The LLM interprets natural language. Do not implement a second natural-language
date parser in the MCP server. Forward valid ISO dates or integer offsets.

Use fresh `taskDate` and `timezone` from `/find-tasks` when resolving relative
dates. They are returned even when there are zero matches. Do not permanently
embed a fixed "today" in initialization instructions or assume the MCP host's
timezone matches the Mac. The user's working timezone is America/Hermosillo;
the backend reports its actual local timezone and applies its own 01:00 cutoff.
If a recording timestamp is explicitly supplied by the client, its interpretation
can be addressed separately; it is not part of the current HTTP API contract.

Keep the existing date-target contract:

- `daysFromToday: 1`, `7` and `30` mean the current backend task day plus that many
  days, not the original due date plus that many days. Existing buttons rely on this.
- `targetDate` chooses an explicit due date. Do not send it together with
  `daysFromToday`, including zero. The backend returns 400 for conflicting inputs.
- Omitting both moves to the current task day. Prefer an explicit target in tools
  when that makes the intended date clearer.

The preferred meaning of "next Saturday" has not been chosen. Treat that as a
user preference to document, not a reason to change the backend API or block
implementation of the tools. A fixed-date utterance needs no such convention.

Rescheduling currently edits the master task's due date and leaves its recurrence
text unchanged. Subsequent recurrence follows the Tasks plugin's rules using
that edited task; `when done` rules use completion time. Preserving a series'
original cadence while moving only one occurrence is not implemented. Do not
silently add series/occurrence parameters or a new recurrence calculation engine.

## Results and error handling

Preserve backend JSON rather than parsing its human-readable `message` strings.
For success, report actual `changedCount`. A zero count or non-empty
`skippedTasks` must not be described as all requested tasks having changed.
Keep returned skipped selections available to the model.

For non-2xx responses, return an MCP tool error with `isError: true`, the HTTP
status, backend `error`, and any `details`. A network failure/timeout is also a
tool error, with an unknown outcome if a mutation may have reached the backend.
Do not retry the mutation automatically: losing a response does not prove that
the operation was never committed. Preserve partial-progress details so the
model does not repeat already-applied operations.

The following are representative backend responses, before MCP wrapping.

Successful search:

```json
{
  "tasks": [{
    "title": "Call dentist",
    "date": "2026-11-10",
    "type": "tasksToday",
    "destination": "master",
    "file": "Master Task List.md",
    "tags": ["todo", "health"],
    "completed": false
  }],
  "count": 1,
  "taskDate": "2026-11-06",
  "timezone": "America/Hermosillo"
}
```

Empty search is a successful result, not an error:

```json
{
  "tasks": [],
  "count": 0,
  "taskDate": "2026-11-06",
  "timezone": "America/Hermosillo"
}
```

Creation returns the rendered line and normalized fields:

```json
{
  "message": "Succesfully created task",
  "updatedTasks": [{
    "title": "Replace filter",
    "date": "2026-11-10",
    "tags": ["todo", "home"],
    "recurrence": "every month when done",
    "line": "- [ ] #todo Replace filter #home 🔁 every month when done 📅 2026-11-10"
  }],
  "changedCount": 1
}
```

Completion returns affected original tasks, not the newly generated recurring
occurrence. File values here are filesystem paths and may differ from search's
vault-relative paths; do not use them to select tasks:

```json
{
  "message": "Succesfully completed task",
  "updatedTasks": [{
    "title": "Call dentist",
    "date": "2026-11-10",
    "type": "tasksToday",
    "file": "../../Documents/Synced Vault//Master Task List.md"
  }],
  "changedCount": 1
}
```

Note insertion uses `updatedTasks` even for ideas/shopping text:

```json
{
  "message": "Successfully inserted note content",
  "updatedTasks": [{ "file": "grocery", "textLine": "- [ ] Milk", "position": "prepend" }],
  "changedCount": 1
}
```

Rescheduling can succeed for some selections while skipping others (HTTP 200):

```json
{
  "message": "Succesfully moved task",
  "updatedTasks": [{ "title": "Call dentist", "previousDate": "2026-11-10", "date": "2026-11-21" }],
  "changedCount": 1,
  "skippedTasks": [{ "text": "Missing task", "date": "2026-11-08" }]
}
```

Unresolved completion is HTTP 404. Selection resolution fails before any file is
written, including when other selections in that batch were found:

```json
{
  "error": "[complete-task] Could not find a task to complete",
  "details": { "missingTasks": [{ "title": "Call dentist", "type": "tasksToday", "date": "2026-11-10" }] }
}
```

Multiple-file completion can encounter a write failure after saving an earlier
file (HTTP 500). An entire batch is not a cross-file transaction:

```json
{
  "error": "Failed to save task completion: Disk full",
  "details": {
    "completedFiles": ["../../Documents/Synced Vault//Master Task List.md"],
    "failedFile": "../../Documents/Synced Vault/Daily Notes/2026/Nov/2026-11-06.md"
  }
}
```

Multiple note-insertion groups can also partially succeed (HTTP 502):

```json
{
  "error": "Obsidian prepend failed: CLI unavailable",
  "details": { "completedGroups": ["ideas:prepend"], "failedGroup": "grocery:prepend" }
}
```

## Implementation checks in the new repository

- Validate tool schemas and test HTTP mappings with a mocked backend, including
  `completed: false`, `completed: null`, array inputs and omitted optional dates.
- Test search → exact completion and search → reschedule using returned titles,
  dates and types, including duplicate matches and undated shopping items.
- Test shopping/idea formatting and mixed multi-item utterances without losing
  quantities, units or the user's language.
- Test ISO target dates alongside unchanged 1/7/30-day offset requests; reject
  conflicting target fields and preserve the backend's 01:00 day boundary.
- Test upstream 400/404/500/502, skipped selections, partial failures and network
  timeouts. Ensure write requests are not automatically retried.
- Test MCP initialization, tools/list in one page, tools/call, authorization and
  the chosen HTTP transport. Verify reachability from the actual phone at deployment.
- Keep live checks read-only unless testing mutations against explicitly designated
  test data. Do not run test completion or expired-task rollover against real tasks.

Do not turn deferred public-release ideas into requirements for this adapter.
General status support, persistent task IDs, request deduplication, global write
locking, CLI discovery, separate scheduled/start dates and undated regular-task
completion remain outside the personal-use scope. The user does not need routine
confirmation prompts for already clear voice commands. Preserve the backend's
current behavior while exposing it through MCP.
