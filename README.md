# opencode-token-tracker

A composer pill for the OpenCode desktop app that shows the current session's cumulative token total. Clicking the pill opens a popover with this session's input, output, and compaction count, the recent sessions (click one to open it), and the all-time token total across every session. Each assistant turn's footer also shows that turn's generation rate in tok/s.

## How it works

Two halves, one plugin folder:

- **Server half** (`src/index.ts`) registers four RPCs - `sessionTotal`, `history`, `grandTotal`, and `turnRates`. Each one opens OpenCode's SQLite database at `~/.local/share/opencode/opencode.db` **read-only** and runs plain `SELECT`s. Live sessions come from `session_v2`; history unions in the pre-2.6 `session` table (frozen at the update) and dedupes by id, with the `session_v2` row winning. Compaction counts come from `session_message` rows with `type = 'compaction'`, so sessions from before the 2.6 update report 0 compactions.
- **GUI half** (`gui/init.js`, Psychoscript, contract `1.21`) registers the composer pill and asks the server half for numbers over `Server.RpcAsync`. That is a POST, so `gui/plugin.toml` declares the `server-write` capability. The pill label updates live as the session grows. `turnRates` returns per-turn generation rates - (output + reasoning) tokens over the window from the turn's first token to its last streamed token - which the GUI half shows in each turn's footer.

No network calls beyond the local RPC to your own OpenCode server. No writes to the database.

## Requirements

- OpenCode desktop **2.6.1** (the version this was built and tested against; GUI contract `1.21`)
- Node/npm for `better-sqlite3`

`@opencode/plugin` is pinned to `2.6.1` in `package.json` - `2.6.2` was not installable when this was written (`ETARGET`), so the pin stays until that resolves.

## Install

1. Clone this repo somewhere stable, then install dependencies:

   ```powershell
   npm install
   ```

2. Add the folder path to the `plugin` array in your `opencode.json`:

   ```json
   { "plugin": ["C:\\path\\to\\opencode-token-tracker"] }
   ```

3. Restart the desktop app.
4. In **Settings > Extensions > Plugins**, find Token Tracker, turn it on, and authorize it when prompted. The desktop host trusts plugin folders by content hash, so any later edit to the folder asks for authorization again the next time you toggle it on. That is expected.

The pill appears in the composer lane of the open session once the session has recorded any tokens.

## Limits

- Tested on Windows with desktop 2.6.1. The database path resolves through your home directory, so macOS/Linux layouts should work, but they are untested.
- Totals are the `tokens_input` + `tokens_output` counters OpenCode itself stores per session - cumulative for the session, not per-step.
- The TUI scaffold (`tui.tsx`, `@opentui/*` deps) is still in the tree from the original plugin layout. The maintained surface is the desktop pill.

## License

MIT - see `LICENSE`.
