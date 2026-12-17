import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"

export default Plugin.define({
  id: "token-tracker.tui",
  setup(context) {
    const [tokens, setTokens] = createSignal({ input: 0, output: 0, total: 0 })

    // Track token usage from session events
    const stopUsage = context.data.on("session.usage.updated", (event) => {
      const sessionID = event.sessionID
      const usage = event.data.usage

      // Update the signal with cumulative tokens
      setTokens(prev => {
        const newInput = prev.input + (usage.input || 0)
        const newOutput = prev.output + (usage.output || 0)
        return {
          input: newInput,
          output: newOutput,
          total: newInput + newOutput
        }
      })
    })

    // Add token count to the prompt footer (visible in both TUI and Desktop)
    const unregisterSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => {
        const t = tokens()
        return (
          <text fg={context.theme.text.base}>
            {" "}Tokens: {t.total.toLocaleString()} (in: {t.input.toLocaleString()}, out: {t.output.toLocaleString()})
          </text>
        )
      }
    })

    return () => {
      stopUsage()
      unregisterSlot()
    }
  },
})