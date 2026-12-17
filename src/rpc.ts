import { Rpc } from "@opencode/plugin/rpc"

export const TokenTracker = Rpc.define({
  id: "token-tracker",
  methods: {
    // Cumulative token totals and compaction count for one session. Reads
    // the live session_v2 row (updated during a session) plus the compaction
    // rows in session_message. Falls back to the frozen old session table
    // for pre-update sessions.
    sessionTotal: {
      input: {
        type: "object",
        properties: {
          sessionId: { type: "string" },
        },
        required: ["sessionId"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          found: { type: "boolean" },
          title: { type: "string" },
          input: { type: "number" },
          output: { type: "number" },
          total: { type: "number" },
          compactions: { type: "number" },
        },
        required: ["found", "title", "input", "output", "total", "compactions"],
        additionalProperties: false,
      },
    },
    history: {
      input: {
        type: "object",
        properties: {
          limit: { type: "number" },
        },
        required: [],
        additionalProperties: false,
      },
      output: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
            input: { type: "number" },
            output: { type: "number" },
            total: { type: "number" },
            created: { type: "string" },
          },
          required: ["id", "title", "input", "output", "total", "created"],
        },
      },
    },
    grandTotal: {
      input: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          sessions: { type: "number" },
          input: { type: "number" },
          output: { type: "number" },
          total: { type: "number" },
        },
        required: ["sessions", "input", "output", "total"],
        additionalProperties: false,
      },
    },
  },
  // Required by the RPC schema even when no events are emitted.
  events: {},
})