// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { describe, expect, it, vi } from "vitest";
import {
  createProxySample,
  DEFAULT_MODEL,
  type FetchTransport,
  type SampleTool,
} from "../src/client.js";
import {
  deferred,
  sonnetToolTurn,
  sonnetToolTurnEvents,
  sseFrame,
  sseResponse,
} from "./fixtures.js";

const endpoint = "https://proxy.example/api/model";
const input = [{ role: "user", content: "Find a sticker." }] as const;
const schema = { type: "object", additionalProperties: false };
const text = (value: string) => ({ type: "text", text: value });
const toolUse = (name: string, id: string, args: unknown) => ({
  type: "tool_use",
  name,
  id,
  input: args,
});
const start = { type: "message_start", message: { content: [] } };
const stop = { type: "message_stop" };
const finish = (reason: string) => ({ type: "message_delta", delta: { stop_reason: reason } });

function tool(name: string, execute: SampleTool["execute"]): SampleTool {
  return { name, description: `Use ${name}`, inputSchema: schema, execute };
}

describe("createProxySample", () => {
  it("sends custom tools and cache breakpoints, then returns results for every requested tool", async () => {
    const args: unknown = JSON.parse('{"__proto__":{"kept":true},"extra":["as supplied"]}');
    const look = vi.fn(async (_args: Record<string, unknown>) => ({ item: "sticker" }));
    const buy = vi.fn(async () => {
      throw new Error("sensitive tool diagnostic");
    });
    const assistant = [
      text("Looking."),
      toolUse("look", "one", args),
      toolUse("buy", "two", { id: "x" }),
      toolUse("missing", "three", {}),
    ];
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValueOnce(Response.json({ content: assistant, stop_reason: "tool_use" }))
      .mockResolvedValueOnce(Response.json({ content: [text("Done.")], stop_reason: "end_turn" }));
    const sample = createProxySample({
      endpoint,
      model: "configured-model",
      system: "Follow the gate.",
      sessionToken: "session",
      stream: false,
      fetch: transport,
    });
    const onText = vi.fn();
    await expect(
      sample([...input], { tools: [tool("look", look), tool("buy", buy)], cache: true, onText }),
    ).resolves.toEqual({ text: "Done." });
    expect(look).toHaveBeenCalledOnce();
    expect(Object.hasOwn(look.mock.calls[0]?.[0] ?? {}, "__proto__")).toBe(true);
    expect(look.mock.calls[0]?.[0]).toEqual(args);
    expect(buy).toHaveBeenCalledWith({ id: "x" });
    expect(onText.mock.calls).toEqual([[{ text: "Looking." }], [{ text: "Done." }]]);

    const first = transport.mock.calls[0]?.[1];
    expect(transport.mock.calls[0]?.[0]).toBe(endpoint);
    expect(first).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { "content-type": "application/json", authorization: "Bearer session" },
    });
    expect([...new Headers(first?.headers).keys()].sort()).toEqual([
      "authorization",
      "content-type",
    ]);
    expect(JSON.parse(String(first?.body))).toMatchObject({
      model: "configured-model",
      stream: false,
      messages: input,
      system: [{ ...text("Follow the gate."), cache_control: { type: "ephemeral" } }],
      tools: [
        { name: "look", description: "Use look", input_schema: schema },
        {
          name: "buy",
          description: "Use buy",
          input_schema: schema,
          cache_control: { type: "ephemeral" },
        },
      ],
    });
    const followUp = JSON.parse(String(transport.mock.calls[1]?.[1]?.body));
    const result = followUp.messages.at(-1);
    expect(followUp.messages.at(-2)).toEqual({ role: "assistant", content: assistant });
    expect(result).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "one", content: '{"item":"sticker"}' },
        {
          type: "tool_result",
          tool_use_id: "two",
          content: "Tool execution failed.",
          is_error: true,
        },
        {
          type: "tool_result",
          tool_use_id: "three",
          content: "Tool is unavailable.",
          is_error: true,
        },
      ],
    });
  });

  it("accepts a JSON fallback with streaming requested and omits unused options", async () => {
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValue(Response.json({ content: [text("Done.")], stop_reason: "end_turn" }));
    await expect(
      createProxySample({ endpoint, fetch: transport })([...input], { tools: [], cache: false }),
    ).resolves.toEqual({ text: "Done." });
    const options = transport.mock.calls[0]?.[1];
    expect([...new Headers(options?.headers)]).toEqual([["content-type", "application/json"]]);
    expect(JSON.parse(String(options?.body))).toEqual({
      model: DEFAULT_MODEL,
      messages: input,
      max_tokens: 2048,
      stream: true,
    });
    expect(DEFAULT_MODEL).toBe("claude-sonnet-5-5");
  });

  it.each([
    "stream",
    "json",
  ])("echoes thinking, signatures and redacted thinking unchanged from a %s tool turn", async (mode) => {
    const first =
      mode === "stream"
        ? sseResponse(sonnetToolTurnEvents)
        : Response.json({ content: sonnetToolTurn, stop_reason: "tool_use" });
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(Response.json({ content: [text("Done.")], stop_reason: "end_turn" }));
    const look = vi.fn(async () => ({ item: "sticker" }));
    const onText = vi.fn();
    await expect(
      createProxySample({ endpoint, fetch: transport })([...input], {
        tools: [tool("look", look)],
        onText,
      }),
    ).resolves.toEqual({ text: "Done." });
    expect(look).toHaveBeenCalledWith({ query: "sticker" });
    // Thinking text is never shown as the reply.
    expect(onText.mock.calls).toEqual([[{ text: "Done." }]]);
    const followUp = JSON.parse(String(transport.mock.calls[1]?.[1]?.body));
    expect(followUp.messages.at(-2)).toEqual({ role: "assistant", content: sonnetToolTurn });
  });

  it("rejects a streamed thinking block that never receives its signature", async () => {
    const unsigned = sonnetToolTurnEvents.filter(
      (event) =>
        !(
          event.type === "content_block_delta" &&
          (event.delta as { type?: string }).type === "signature_delta" &&
          event.index === 0
        ),
    );
    const transport = vi.fn<FetchTransport>().mockResolvedValue(sseResponse(unsigned));
    const look = vi.fn(async () => "ok");
    await expect(
      createProxySample({ endpoint, fetch: transport })([...input], {
        tools: [tool("look", look)],
      }),
    ).rejects.toThrow("Invalid model response.");
    expect(look).not.toHaveBeenCalled();
  });

  it("emits text as deltas arrive and reconstructs a streamed tool call", async () => {
    const streamedText = deferred<void>();
    const releaseBody = deferred<Uint8Array>();
    const encoder = new TextEncoder();
    const initialEvents = [
      start,
      { type: "content_block_start", index: 0, content_block: text("") },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Café" } },
    ];
    const laterEvents = [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: " search" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: toolUse("look", "one", {}) },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: '{"search":' },
      },
      {
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: '"☕"}' },
      },
      { type: "content_block_stop", index: 1 },
      finish("tool_use"),
      stop,
    ];
    const first = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(initialEvents.map(sseFrame).join("")));
        },
        async pull(controller) {
          controller.enqueue(await releaseBody.promise);
          controller.close();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
    const second = sseResponse([
      start,
      { type: "content_block_start", index: 0, content_block: text("") },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "☕ found." } },
      { type: "content_block_stop", index: 0 },
      finish("end_turn"),
      stop,
    ]);
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const execute = vi.fn(async () => "found");
    const onText = vi.fn(() => streamedText.resolve());
    const pending = createProxySample({ endpoint, fetch: transport })([...input], {
      tools: [tool("look", execute)],
      onText,
    });
    await streamedText.promise;
    expect(onText.mock.calls).toEqual([[{ text: "Café" }]]);
    expect(execute).not.toHaveBeenCalled();
    releaseBody.resolve(encoder.encode(laterEvents.map(sseFrame).join("")));
    await expect(pending).resolves.toEqual({ text: "☕ found." });
    expect(execute).toHaveBeenCalledWith({ search: "☕" });
    expect(onText.mock.calls).toEqual([
      [{ text: "Café" }],
      [{ text: " search" }],
      [{ text: "☕ found." }],
    ]);
  });

  it("refuses to execute a tool when no follow-up turn remains", async () => {
    const transport = vi
      .fn<FetchTransport>()
      .mockImplementation(async () =>
        Response.json({ content: [toolUse("look", "one", {})], stop_reason: "tool_use" }),
      );
    const execute = vi.fn(async () => "ok");
    await expect(
      createProxySample({ endpoint, maxTurns: 2, fetch: transport })([...input], {
        tools: [tool("look", execute)],
      }),
    ).rejects.toThrow("Model turn limit reached.");
    expect(transport).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("never executes tools from a truncated streamed turn", async () => {
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValue(
        sseResponse([
          start,
          { type: "content_block_start", index: 0, content_block: toolUse("look", "one", {}) },
          { type: "content_block_stop", index: 0 },
          finish("tool_use"),
        ]),
      );
    const execute = vi.fn(async () => "ok");
    await expect(
      createProxySample({ endpoint, fetch: transport })([...input], {
        tools: [tool("look", execute)],
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it("aborts without exposing a signal reason or waiting for a stalled fetch", async () => {
    const abort = new AbortController();
    const pendingFetch = deferred<Response>();
    const transport = vi.fn<FetchTransport>(() => pendingFetch.promise);
    const sample = createProxySample({ endpoint, fetch: transport });
    const result = sample([...input], { tools: [], signal: abort.signal });
    expect(transport.mock.calls[0]?.[1]?.signal).toBe(abort.signal);
    abort.abort(new Error("private reason"));
    await expect(result).rejects.toMatchObject({
      name: "AbortError",
      message: "Sampling was aborted.",
    });
    pendingFetch.resolve(Response.json({}));
    await expect(sample([...input], { tools: [], signal: abort.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each([
    "text/event-stream",
    "application/json",
  ])("cancels a stalled %s body on abort", async (contentType) => {
    const abort = new AbortController();
    const cancel = vi.fn();
    const reading = deferred<void>();
    const transport = vi.fn<FetchTransport>().mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>(
          { cancel, pull: () => reading.resolve() },
          { highWaterMark: 0 },
        ),
        {
          headers: { "content-type": contentType },
        },
      ),
    );
    const onText = vi.fn();
    const result = createProxySample({ endpoint, signal: abort.signal, fetch: transport })(
      [...input],
      {
        tools: [],
        onText,
      },
    );
    await reading.promise;
    abort.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(onText).not.toHaveBeenCalled();
  });

  it("does not execute the next tool after aborting a pending execution", async () => {
    const abort = new AbortController();
    const entered = deferred<void>();
    const pendingTool = deferred<string>();
    const first = vi.fn(() => {
      entered.resolve();
      return pendingTool.promise;
    });
    const second = vi.fn(async () => "should not run");
    const transport = vi.fn<FetchTransport>().mockResolvedValue(
      Response.json({
        content: [toolUse("first", "one", {}), toolUse("second", "two", {})],
        stop_reason: "tool_use",
      }),
    );
    const result = createProxySample({ endpoint, signal: abort.signal, fetch: transport })(
      [...input],
      {
        tools: [tool("first", first), tool("second", second)],
      },
    );
    await entered.promise;
    abort.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    pendingTool.resolve("late");
    expect(second).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledOnce();
  });

  it("uses a short error for a failed proxy response or rejected fetch", async () => {
    const transport = vi
      .fn<FetchTransport>()
      .mockResolvedValueOnce(new Response("private data", { status: 403 }))
      .mockRejectedValueOnce(new Error("private URL"));
    const sample = createProxySample({ endpoint, fetch: transport });
    await expect(sample([...input], { tools: [] })).rejects.toThrow("Model request failed (403).");
    await expect(sample([...input], { tools: [] })).rejects.toThrow("Model request failed.");
  });
});
