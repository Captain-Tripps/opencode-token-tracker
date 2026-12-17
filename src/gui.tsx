import { For, Show, createSignal, onMount } from "solid-js"
import { Plugin, ComposerPill, type ComposerPillMenuProps } from "@opencode/plugin/gui"
import { TokenTracker } from "./rpc"

// Minimal shapes of the host's synced session messages. The synced store
// (session.server.data) is the same source the app's own context panel reads,
// so these numbers agree with what the user sees there.
interface SyncTokens {
  input: number
  output: number
}
interface SyncMessage {
  type: string
  tokens?: SyncTokens
}

interface SessionStats {
  input: number
  output: number
  total: number
  compactions: number
}

interface SessionHistory {
  id: string
  title: string
  input: number
  output: number
  total: number
  created: string
}

interface GrandTotal {
  sessions: number
  input: number
  output: number
  total: number
}

// Verified against opencode.db: summing tokens over assistant AND compaction
// messages reproduces session.tokens_input / tokens_output exactly.
function statsFromMessages(messages: readonly SyncMessage[]): SessionStats {
  let input = 0
  let output = 0
  let compactions = 0
  for (const m of messages) {
    if (m.tokens) {
      input += m.tokens.input || 0
      output += m.tokens.output || 0
    }
    if (m.type === "compaction") {
      compactions += 1
    }
  }
  return { input, output, total: input + output, compactions }
}

export default Plugin.define({
  setup(ctx) {
    ctx.add(ComposerPill, {
      id: "tokens",
      show: (input) => {
        const session = input.session
        const messages = session.server.data.session.message.list(session.id) as SyncMessage[]

        // The synced store is paginated; ask for the full transcript once
        // per session so the totals cover the whole conversation.
        if (messages.length > 0 && session.server.data.session.message.more(session.id) && !loadMoreRequested.has(session.id)) {
          loadMoreRequested.add(session.id)
          void session.server.data.session.message.loadMore(session.id, { all: true })
        }

        if (messages.length === 0) {
          // Nothing synced yet: show no pill rather than a wrong "0 tokens".
          if (session.server.data.session.message.loading(session.id)) return undefined
          const stats = statsFromMessages(messages)
          if (stats.total === 0 && stats.compactions === 0) return undefined
        }

        const stats = statsFromMessages(messages)

        return {
          label: `${stats.total.toLocaleString()} tokens`,
          icon: "status",
          title: "Session token usage",
        }
      },
      // The host renders this every time the popover opens; it is a sibling
      // of `show` on the registry entry, not a field of the view.
      menu: (input: ComposerPillMenuProps) => (
        <TokenMenu session={input.session} client={ctx.client} close={input.close} />
      ),
    })
  },
})

// Sessions whose full transcript we have already asked the store to load.
const loadMoreRequested = new Set<string>()

function TokenMenu(props: { session: ComposerPillMenuProps["session"]; client: unknown; close(): void }) {
  const [history, setHistory] = createSignal<SessionHistory[]>([])
  const [grand, setGrand] = createSignal<GrandTotal | null>(null)

  // The host renders the menu each time the popover opens, so this runs
  // per open and the history is always current.
  onMount(() => {
    const rpc = (props.client as {
      rpc(contract: unknown): {
        history(input: { limit?: number }): Promise<SessionHistory[]>
        grandTotal(input: Record<string, never>): Promise<GrandTotal>
      }
    }).rpc(TokenTracker)

    rpc.history({ limit: 10 })
      .then(setHistory)
      .catch(() => setHistory([]))
    rpc.grandTotal({})
      .then(setGrand)
      .catch(() => setGrand(null))
  })

  const session = props.session
  const messages = session.server.data.session.message.list(session.id) as SyncMessage[]
  const stats = statsFromMessages(messages)

  return (
    <div style={{ display: "flex", "flex-direction": "column", gap: "10px", "min-width": "300px", padding: "4px 6px" }}>
      <div>
        <div style={{ "font-weight": 600, "margin-bottom": "4px" }}>This session</div>
        <div>Input: {stats.input.toLocaleString()}</div>
        <div>Output: {stats.output.toLocaleString()}</div>
        <div>Compactions: {stats.compactions}</div>
      </div>

      <Show when={history().length > 0}>
        <div>
          <div style={{ "font-weight": 600, "margin-bottom": "4px" }}>Recent sessions</div>
          <For each={history()}>
            {(s) => (
              <div style={{ display: "flex", "justify-content": "space-between", gap: "12px" }}>
                <span
                  style={{
                    overflow: "hidden",
                    "text-overflow": "ellipsis",
                    "white-space": "nowrap",
                    "max-width": "210px",
                  }}
                >
                  {s.title}
                </span>
                <span>{s.total.toLocaleString()}</span>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={grand()}>
        {(g) => (
          <div style={{ "border-top": "1px solid rgba(128,128,128,0.35)", "padding-top": "6px" }}>
            All time: {g().total.toLocaleString()} tokens across {g().sessions} sessions
          </div>
        )}
      </Show>
    </div>
  )
}