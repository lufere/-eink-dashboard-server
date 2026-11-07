# Deferred improvements for a public release

These items are intentionally outside the current personal-use scope. Revisit
them if the service is shared, its task conventions change, or its clients start
issuing overlapping mutations. They are accepted limitations, not implementation
requests. Personal use alone does not guarantee that requests cannot overlap.

The current task-selection contract is an exact title fetched from this server
and its date. All exact duplicates on that date should be completed. An extra
selection/confirmation step or persistent task IDs are not required for this
workflow.

- **Retry handling and request deduplication.** The current server contains no
  automatic request-retry logic, so this is not an active problem in the personal
  workflow. A future client could retry after the server saves a completion but
  its response is lost. The recent exact-title change prevents sequential retries
  from adding duplicate completion dates or recurring occurrences for ordinary
  tasks; a regression test confirms that the second request fails with "task not
  found" without another write. If retries are introduced, consider returning
  "already completed" and using request IDs to deduplicate mutations, especially
  task creation. Do not add automatic retries as part of this improvement.

- **In-progress, cancelled and configurable statuses.** Only unchecked and
  completed tasks are used personally. Supporting `[/]`, `[-]` or arbitrary
  Tasks-plugin status transitions is unnecessary for the current workflow. A
  public release could honor configured status types and their completion or
  cancellation metadata instead of assuming `[ ]` and `[x]`.

- **Protection against overlapping writes.** Deferred while the personal
  workflow uses one mutation at a time. A future MCP client could issue a
  completion and a creation for the master task list simultaneously, even for
  one user. Both operations can read the same original file; the later write can
  discard the earlier change. This is a possibility, not a claim that the Pebble
  client currently schedules writes in parallel. MCP does not provide a file
  mutation queue for this application. Its HTTP transport permits concurrent
  communication. [MCP transport documentation](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

  Arrays help when a single request applies several changes using one read/write
  cycle. Creation, completion, note insertion and rescheduling now accept batches;
  completion groups changes into one read/write cycle per file, and insertion
  groups content into one CLI call per destination and position. Even a batch request does not exclude a second
  overlapping request. Possible future solutions include a per-file mutation
  queue and performing edits inside Obsidian through `Vault.process()`. Editing
  in Obsidian or syncing the same file can introduce another writer independently
  of the number of server users.

  `app.vault.process(file, transform)` receives current file text, runs a
  synchronous transformation, and saves its returned text as a coordinated
  read/modify/write operation. Obsidian recommends it over separate reads and
  modifications to avoid stale-content overwrites. It runs inside Obsidian, so
  this standalone Node server must invoke it through a bridge. The Obsidian CLI
  `eval` command is such a bridge: it can execute JavaScript using
  `app.vault.process()` inside the running app. No separate plugin is required
  just to access that method. [Obsidian CLI documentation](https://obsidian.md/help/cli)
  It is not a transaction across multiple files or a global lock on external
  `fs.writeFile()` calls. [Obsidian Vault API documentation](https://docs.obsidian.md/Plugins/Vault)

- **Separate scheduled and due dates.** This workflow intentionally uses
  "scheduled task" to mean a dated task with a `📅` due date. It does not use a
  separate scheduled-date concept. Keep that behavior and naming for personal
  use. A public release could distinguish `dueDate` (`📅`), `scheduledDate`
  (`⏳`) and possibly `startDate` (`🛫`) in parsing, creation, filtering and
  rescheduling, with explicit documentation of which date each operation edits.

- **Completion of undated regular tasks.** The personal frontend only permits
  completion once a regular task has a due date, so general undated-task
  completion is outside the current scope. A public release could support it
  explicitly without relying on that frontend rule. Shopping-list items are an
  intentional exception: `grocery`/`shopping` completion supports undated items.

- **CLI task discovery.** The current parser supports the Markdown conventions
  used personally, so replacing it with Obsidian CLI discovery is not an active
  requirement. For a public release, evaluate `tasks … format=json` for native
  task identification, file paths and line numbers. It could reduce parsing
  maintenance, but still needs the service's custom due-date/tag/expiry rules and
  adds a dependency on the running Obsidian app. [Obsidian CLI documentation](https://obsidian.md/help/cli)
