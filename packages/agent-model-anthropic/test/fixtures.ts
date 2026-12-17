// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
export function sseFrame(event: Record<string, unknown>): string {
  return `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`;
}

export function sseResponse(events: Record<string, unknown>[]): Response {
  const bytes = new TextEncoder().encode(events.map(sseFrame).join(""));
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.length) {
        controller.close();
        return;
      }
      const next = Math.min(offset + 11, bytes.length);
      controller.enqueue(bytes.subarray(offset, next));
      offset = next;
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

/**
 * A two-turn tool exchange in the shape claude-sonnet-5-5 returns (review finding H1 on #845).
 * No live capture was possible from the authoring session (no API key, no spend), so the
 * blocks follow the documented shapes from platform.claude.com build-with-claude/thinking
 * and streaming (December 2026): an omitted-display reasoning block with an empty
 * `thinking` and an opaque `signature`, a progress-update block with summary text, a
 * redacted block carrying only `data`, then the tool call. Signatures are placeholders.
 */
export const sonnetToolTurn = [
  { type: "thinking", thinking: "", signature: "EqMBCkYICxIMplaceholderReasoning==" },
  {
    type: "thinking",
    thinking: "Searching the shop for a sticker before proposing a purchase.",
    signature: "Es8CCkYICxIMplaceholderProgressUpdate==",
  },
  { type: "redacted_thinking", data: "EmwKAhgBEgyplaceholderRedacted==" },
  { type: "tool_use", id: "toolu_01", name: "look", input: { query: "sticker" } },
] as const;

/** The same assistant turn as the streamed events a Messages stream emits for it. */
export const sonnetToolTurnEvents: Record<string, unknown>[] = [
  { type: "message_start", message: { content: [], usage: { input_tokens: 10 } } },
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking", thinking: "", signature: "" },
  },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "signature_delta", signature: sonnetToolTurn[0].signature },
  },
  { type: "content_block_stop", index: 0 },
  {
    type: "content_block_start",
    index: 1,
    content_block: { type: "thinking", thinking: "", signature: "" },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "thinking_delta", thinking: "Searching the shop for a sticker " },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "thinking_delta", thinking: "before proposing a purchase." },
  },
  {
    type: "content_block_delta",
    index: 1,
    delta: { type: "signature_delta", signature: sonnetToolTurn[1].signature },
  },
  { type: "content_block_stop", index: 1 },
  { type: "content_block_start", index: 2, content_block: { ...sonnetToolTurn[2] } },
  { type: "content_block_stop", index: 2 },
  {
    type: "content_block_start",
    index: 3,
    content_block: { type: "tool_use", id: "toolu_01", name: "look", input: {} },
  },
  {
    type: "content_block_delta",
    index: 3,
    delta: { type: "input_json_delta", partial_json: '{"query":"sticker"}' },
  },
  { type: "content_block_stop", index: 3 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 40 } },
  { type: "message_stop" },
];
