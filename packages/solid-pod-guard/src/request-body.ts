// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Fable 5
/**
 * DoS containment for the OPTIONAL JSON body (which is consumed BEFORE the
 * rate limiter's post-verification accounting can help): a hard byte cap
 * enforced while the stream is consumed, plus a read deadline. Guarded routes
 * carry small JSON control payloads only — these are deliberately fixed, not
 * options (a configurable cap on a security boundary is a knob to weaken it).
 */
const MAX_BODY_BYTES = 64 * 1024;
const BODY_READ_DEADLINE_MS = 10_000;

/**
 * Consume the raw body under the size cap + deadline. The `Content-Length`
 * precheck is an optimization only — a chunked body may omit or lie about
 * it, so the cap is ALSO enforced while the stream is consumed.
 */
export async function readBoundedBody(request: Request): Promise<string | Response> {
  const oversize = () =>
    Response.json(
      {
        simulated: true,
        error: "body_too_large",
        detail: `body must not exceed ${MAX_BODY_BYTES} bytes`,
      },
      { status: 413 },
    );
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    void request.body?.cancel().catch(() => {});
    return oversize();
  }
  if (request.body === null) return "";
  const unreadable = () =>
    Response.json(
      { simulated: true, error: "malformed_request", detail: "body could not be read" },
      { status: 400 },
    );
  if (request.body.locked || request.bodyUsed) return unreadable();
  const reader = request.body.getReader();
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    // Cancelling resolves the pending read as done — the loop exits and the
    // timeout is surfaced below instead of a silently truncated body.
    void reader.cancel().catch(() => {});
  }, BODY_READ_DEADLINE_MS);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        // Fire-and-forget: the reject must NOT wait on the source's
        // cancellation algorithm — a malicious source whose cancel never
        // settles would otherwise hold the 413 hostage.
        reader.cancel().catch(() => {});
        return oversize();
      }
      chunks.push(value);
    }
  } catch {
    return unreadable();
  } finally {
    clearTimeout(deadline);
    reader.releaseLock();
  }
  if (timedOut) {
    return Response.json(
      {
        simulated: true,
        error: "body_timeout",
        detail: "body was not received before the read deadline",
      },
      { status: 408 },
    );
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}
