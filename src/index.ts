import { Plugin } from "@opencode/plugin"
import { TokenTracker } from "./rpc"
import Database from "better-sqlite3"
import os from "os"
import path from "path"

// Token data lives in the OpenCode SQLite database. Since the 2.6.x app
// update, live sessions are written to session_v2 + session_message while
// the old session/message tables are frozen at the update date. History
// queries therefore UNION both session tables and dedupe by id, with the
// v2 row winning when an id exists in both. The live session's cumulative
// totals come from its session_v2 row, which the app keeps updated during
// a session (the old table's row for the live session is absent or zero).

function openDb() {
  const dbPath = path.join(process.env.USERPROFILE || os.homedir(), ".local", "share", "opencode", "opencode.db")
  return new Database(dbPath, { readonly: true })
}

// One row per session across both tables. src 0 = old table, 1 = session_v2.
const SESSIONS_UNION = `
  SELECT id, title, COALESCE(tokens_input, 0) AS tokens_input,
         COALESCE(tokens_output, 0) AS tokens_output, time_created, 0 AS src
  FROM session
  WHERE COALESCE(tokens_input, 0) > 0 OR COALESCE(tokens_output, 0) > 0
  UNION ALL
  SELECT id, title, COALESCE(tokens_input, 0),
         COALESCE(tokens_output, 0), time_created, 1
  FROM session_v2
  WHERE COALESCE(tokens_input, 0) > 0 OR COALESCE(tokens_output, 0) > 0
`

// The CTE above, reduced to one row per id: the v2 row (src 1) wins ties.
const DEDUPED_SESSIONS = `
  WITH all_rows AS (${SESSIONS_UNION}),
  winners AS (
    SELECT id, MAX(src) AS src FROM all_rows GROUP BY id
  )
`

export default Plugin.define({
  id: "token-tracker",
  async setup(ctx) {
    await ctx.rpc.register(TokenTracker, {
      sessionTotal: async (input) => {
        const sessionId = (input as { sessionId?: string })?.sessionId
        const empty = { found: false, title: "", input: 0, output: 0, total: 0, compactions: 0 }
        if (!sessionId) return empty

        try {
          const db = openDb()
          try {
            // Live sessions: session_v2. Pre-update sessions: the frozen
            // old session table.
            const row =
              (db.prepare(`
                SELECT title, COALESCE(tokens_input, 0) AS tokens_input,
                       COALESCE(tokens_output, 0) AS tokens_output
                FROM session_v2 WHERE id = ?
              `).get(sessionId) as any) ||
              (db.prepare(`
                SELECT title, COALESCE(tokens_input, 0) AS tokens_input,
                       COALESCE(tokens_output, 0) AS tokens_output
                FROM session WHERE id = ?
              `).get(sessionId) as any)

            if (!row) return empty

            // Compaction rows are typed only in session_message; the frozen
            // old message table has none.
            const comp = db.prepare(`
              SELECT COUNT(*) AS n FROM session_message
              WHERE session_id = ? AND type = 'compaction'
            `).get(sessionId) as any

            const input = (row.tokens_input as number) || 0
            const output = (row.tokens_output as number) || 0
            return {
              found: true,
              title: (row.title as string) || "Untitled",
              input,
              output,
              total: input + output,
              compactions: (comp?.n as number) || 0,
            }
          } finally {
            db.close()
          }
        } catch (err) {
          console.error("[token-tracker] sessionTotal query failed:", err)
          return empty
        }
      },

      history: async (input) => {
        const limit = (input as { limit?: number })?.limit ?? 50

        try {
          const db = openDb()
          try {
            const sessions = db.prepare(`
              ${DEDUPED_SESSIONS}
              SELECT
                a.id AS id,
                a.title AS title,
                a.tokens_input AS tokens_input,
                a.tokens_output AS tokens_output,
                (a.tokens_input + a.tokens_output) AS total,
                datetime(a.time_created/1000, 'unixepoch') AS created
              FROM all_rows a
              JOIN winners w ON w.id = a.id AND w.src = a.src
              ORDER BY a.time_created DESC
              LIMIT ?
            `).all(limit)

            return sessions.map((s: any) => ({
              id: s.id as string,
              title: (s.title as string) || "Untitled",
              input: (s.tokens_input as number) || 0,
              output: (s.tokens_output as number) || 0,
              total: (s.total as number) || 0,
              created: (s.created as string) || "",
            }))
          } finally {
            db.close()
          }
        } catch (err) {
          console.error("[token-tracker] history query failed:", err)
          return []
        }
      },

      grandTotal: async () => {
        try {
          const db = openDb()
          try {
            const stats = db.prepare(`
              ${DEDUPED_SESSIONS}
              SELECT
                COUNT(*) AS sessions,
                COALESCE(SUM(a.tokens_input), 0) AS input,
                COALESCE(SUM(a.tokens_output), 0) AS output,
                COALESCE(SUM(a.tokens_input + a.tokens_output), 0) AS total
              FROM all_rows a
              JOIN winners w ON w.id = a.id AND w.src = a.src
            `).get() as any

            return {
              sessions: stats?.sessions || 0,
              input: stats?.input || 0,
              output: stats?.output || 0,
              total: stats?.total || 0,
            }
          } finally {
            db.close()
          }
        } catch (err) {
          console.error("[token-tracker] grand total query failed:", err)
          return { sessions: 0, input: 0, output: 0, total: 0 }
        }
      },

      turnRates: async (input) => {
        const sessionId = (input as { sessionId?: string })?.sessionId
        if (!sessionId) return []

        try {
          const db = openDb()
          try {
            const rows = db.prepare(`
              SELECT id, data FROM session_message
              WHERE session_id = ? AND type = 'assistant'
              ORDER BY time_created DESC LIMIT 200
            `).all(sessionId) as any[]

            const out: { messageId: string; output: number; reasoning: number; seconds: number; rate: number }[] = []
            for (const row of rows) {
              let data: any
              try {
                data = typeof row.data === "string" ? JSON.parse(row.data) : row.data
              } catch {
                continue
              }
              const output = data?.tokens?.output || 0
              const reasoning = data?.tokens?.reasoning || 0
              const start = data?.time?.firstToken
              const end = data?.time?.streamed || data?.time?.completed
              if (!output || !start || !end || end <= start) continue
              const seconds = (end - start) / 1000
              out.push({
                messageId: row.id as string,
                output,
                reasoning,
                seconds: Math.round(seconds * 100) / 100,
                rate: Math.round(((output + reasoning) / seconds) * 10) / 10,
              })
              if (out.length >= 60) break
            }
            return out
          } finally {
            db.close()
          }
        } catch (err) {
          console.error("[token-tracker] turn rates query failed:", err)
          return []
        }
      },
    })
  },
})