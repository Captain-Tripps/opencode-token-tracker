// Token Tracker - GUI half for OpenCode Desktop (Psychoscript plugin,
// contract 1.21). Shows a composer pill with the current session's cumulative
// token total and a popover with per-session stats, recent sessions and the
// all-time total. Numbers come from the server-side token-tracker plugin's
// RPCs, which read OpenCode's SQLite database (session_v2 + session_message,
// UNIONed with the frozen pre-update session table for history).

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "token-tracker"

// Frozen style objects: the host decodes them once and copies per node.
const COL = Object.freeze({ gap: 6 })
const HEAD = Object.freeze({ size: 13, weight: "semibold" })
const MUTED = Object.freeze({ size: 12, color: "text-weak" })
const ROW = Object.freeze({ gap: 12, w: "full", justify: "between" })
const TITLE = Object.freeze({ size: 12, truncate: true, noWrap: true, maxLines: 1 })
const NUM = Object.freeze({ size: 12, tabular: true })

function fmt(n) {
  // Manual grouping: the VM's toLocaleString does not insert separators.
  n = Math.trunc(n || 0)
  const neg = n < 0
  let s = String(Math.abs(n))
  let out = ""
  while (s.length > 3) {
    out = "," + s.slice(-3) + out
    s = s.slice(0, -3)
  }
  return (neg ? "-" : "") + s + out
}

module.exports = plugin.defineWindow((ctx) => {
  const { Server, Sessions, Tabs } = ctx.services

  // --- cached state -------------------------------------------------------
  // stats: sessionId -> { found, title, input, output, total, compactions }
  const stats = new Map()
  const pending = new Set() // sessionIds with an RPC in flight
  const lastFetch = new Map() // sessionId -> timestamp of last fetch
  let history = []
  let grand = null
  let historyPending = false
  let lastHistoryFetch = 0
  const rates = new Map() // messageId -> tokens/sec for that turn
  const ratesFor = new Set() // sessionIds with a rates fetch done or pending

  // Bumped whenever cached data changes; asking for a redraw makes the host
  // call `show`/`renderMenu` again, which read the caches above.
  const refresh = ctx.CreateSignal()
  function bump() {
    refresh.Fire()
  }

  function rpc(method, input) {
    return Server.RpcAsync(RPC_ID, method, input).then((res) => {
      if (res.ok && res.json !== undefined && res.json !== null) {
        // The RPC wire body wraps the payload: { output: <result> }.
        const body = res.json
        return body && typeof body === "object" && "output" in body ? body.output : body
      }
      throw new Error(res.error || "RPC " + method + " failed (HTTP " + res.status + ")")
    })
  }

  // Cumulative stats for one session. Throttled: at most one fetch per
  // 3 seconds unless `force` (route changes and the poll loop force).
  function loadSession(sessionId, force) {
    if (!sessionId) return
    const now = Date.now()
    if (pending.has(sessionId)) return
    if (!force && stats.has(sessionId) && now - (lastFetch.get(sessionId) || 0) < 3000) return
    lastFetch.set(sessionId, now)
    pending.add(sessionId)
    rpc("sessionTotal", { sessionId })
      .then((json) => {
        stats.set(sessionId, json)
        bump()
      })
      .catch(() => {
        // Leave the cache as-is; the next event or poll retries.
      })
      .then(() => {
        pending.delete(sessionId)
      })
  }

  // Recent sessions + all-time total. Throttled to one fetch per 30 s.
  function loadHistory(force) {
    const now = Date.now()
    if (historyPending) return
    if (!force && history.length > 0 && now - lastHistoryFetch < 30000) return
    lastHistoryFetch = now
    historyPending = true
    Promise.all([rpc("history", { limit: 10 }), rpc("grandTotal", {})])
      .then(([h, g]) => {
        history = Array.isArray(h) ? h : []
        grand = g && typeof g === "object" ? g : null
        bump()
      })
      .catch(() => {})
      .then(() => {
        historyPending = false
      })
  }

  // Per-turn generation rates for the message footers. The poll loop
  // deletes the session from ratesFor so new turns get picked up.
  function loadRates(sessionId) {
    if (!sessionId || ratesFor.has(sessionId)) return
    ratesFor.add(sessionId)
    rpc("turnRates", { sessionId })
      .then((list) => {
        if (Array.isArray(list)) {
          for (const r of list) rates.set(r.messageId, r.rate)
        }
        bump()
      })
      .catch(() => {
        ratesFor.delete(sessionId)
      })
  }

  // --- reactive wiring ----------------------------------------------------
  try {
    Sessions.RoutedChanged.Connect((session) => {
      if (session) loadSession(session.id, true)
      loadHistory(false)
    })

    Sessions.Changed.Connect((session) => {
      if (session) loadSession(session.id, false)
    })
  } catch (e) {
    // Registration below must still happen; the poll loop covers refresh.
  }

  // Keep the live session's total current even when no event fires: the
  // session_v2 row is updated by the server during a session.
  function poll() {
    task.delay(10, () => {
      try {
        const s = Sessions.Routed()
        if (s) {
          loadSession(s.id, true)
          ratesFor.delete(s.id)
          loadRates(s.id)
        }
        poll()
      } catch (e) {
        // Window teardown: stop polling.
      }
    })
  }
  try {
    poll()
  } catch (e) {
    // A failed first poll must not abort setup before the pill registers.
  }

  // First paint: load whatever session this window already shows.
  try {
    const initial = Sessions.Routed()
    if (initial) {
      loadSession(initial.id, true)
      loadHistory(false)
    }
  } catch (e) {
    // RoutedChanged will load it when the window routes a session.
  }

  // --- the pill ------------------------------------------------------------
  ctx.AddComposerPill({
    id: "tokens",
    order: 10,
    show: (props) => {
      const sessionId = props && props.sessionId
      if (!sessionId) return undefined
      // Kick the fetch; show must stay synchronous, so this call may render
      // without data. The signal fired on arrival redraws the pill.
      loadSession(sessionId, false)
      const st = stats.get(sessionId)
      if (!st) return { label: "tokens …", icon: "status", title: "Session token usage" }
      if (!st.found || st.total === 0) return undefined
      return {
        label: fmt(st.total) + " tokens",
        icon: "status",
        title: "Session token usage",
      }
    },
    renderMenu: (view, props) => {
      const sessionId = props && props.sessionId
      if (sessionId) loadSession(sessionId, false)
      loadHistory(false)

      const st = sessionId ? stats.get(sessionId) : null
      const children = []

      // This session
      children.push(ui.text("This session", HEAD))
      if (!st) {
        children.push(ui.shimmer("Loading token usage...", MUTED))
      } else if (!st.found) {
        children.push(ui.text("No token data for this session yet.", MUTED))
      } else {
        children.push(
          ui.row(ROW, [ui.text("Input", MUTED), ui.text(fmt(st.input), NUM)]),
          ui.row(ROW, [ui.text("Output", MUTED), ui.text(fmt(st.output), NUM)]),
          ui.row(ROW, [ui.text("Compactions", MUTED), ui.text(String(st.compactions || 0), NUM)]),
          ui.divider(),
        )
      }

      // Recent sessions (click a row to open that session)
      if (history.length > 0) {
        children.push(ui.text("Recent sessions", HEAD))
        for (const s of history) {
          children.push(
            ui.row(
              ROW,
              {
                key: "hist-" + s.id,
                onPress: () => {
                  Tabs.Open({ sessionId: s.id })
                },
              },
              [ui.text(s.title || "Untitled", TITLE), ui.text(fmt(s.total), NUM)],
            ),
          )
        }
        children.push(ui.divider())
      }

      // All time
      if (grand) {
        children.push(
          ui.text(
            "All time: " + fmt(grand.total) + " tokens across " + fmt(grand.sessions) + " sessions",
            MUTED,
          ),
        )
      }

      return ui.col(COL, { minW: 300, maxW: 420 }, children)
    },
  })

  // --- per-turn rate in the message footer --------------------------------
  ctx.AddSlot({
    id: "turn-rate",
    at: "session.message.footer",
    render: (view, props) => {
      if (!props.completed || !props.messageId) return null
      loadRates(props.sessionId)
      const rate = rates.get(props.messageId)
      if (!rate) return null
      return ui.text((rate < 10 ? rate.toFixed(1) : String(Math.round(rate))) + " tok/s", MUTED)
    },
  })
})