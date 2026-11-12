# E-ink dashboard server

Install dependencies with `npm install`, then run `npm start` to serve on port 3000.
The server runs its TypeScript entry point directly so its existing asset and data
paths continue to work. Keep development dependencies installed for `ts-node`.

See [task and note API](docs/task-api.md) for single-item and batch request formats,
and [deferred improvements](docs/deferred-public-release-improvements.md) for
features outside the personal-use scope.
The [MCP server handoff](docs/mcp-server-handoff.md) describes how to build a
separate HTTP MCP adapter for Pebble Index 01.

## Automatic startup on macOS

Run `npm run service:install` from this checkout. This installs a per-user
LaunchAgent, starts the server immediately, and starts it again whenever you log
in to macOS. macOS restarts the server if it exits. It runs in the background
without an open terminal. It requires an active login session and does not run
while the Mac is asleep.

- Check status: `npm run service:status`
- Restart after code changes: `npm run service:restart`
- Stop and remove automatic startup: `npm run service:uninstall`
- Logs: `~/Library/Logs/eink-dashboard-server/stdout.log` and `stderr.log`
- LaunchAgent: `~/Library/LaunchAgents/local.eink-dashboard-server.plist`

The installer records the current checkout and Node executable paths, including
Node installations managed by nvm. Re-run `npm run service:install` if you move
the checkout or remove/change that Node installation. Image conversion also
requires ImageMagick (`magick`) on the Homebrew or system PATH.

Stop the background service before using `npm run dev`, since both use port 3000.
