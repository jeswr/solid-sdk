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
