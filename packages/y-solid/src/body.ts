// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
/**
 * Read a response body into bytes with a fail-closed size cap, streaming so an
 * unbounded (content-length-less) body cannot be buffered whole before the cap
 * is hit. Honours a declared `content-length` for a fast-fail, then enforces the
 * cap on the actual bytes streamed (a lying/absent content-length can't bypass
 * it). Throws if the body exceeds `cap`.
 */
export async function readBodyCapped(res: Response, cap: number, url: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) {
    throw new Error(
      `[y-solid] resource ${url} exceeds max size (content-length ${declared} > ${cap} bytes); refused`,
    );
  }
  const body = res.body;
  if (!body) {
    // No stream available (e.g. an empty body): fall back to a buffered read,
    // then enforce the cap on the materialised bytes.
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > cap) {
      throw new Error(
        `[y-solid] resource ${url} exceeds max size (${buf.byteLength} > ${cap} bytes); refused`,
      );
    }
    return buf;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > cap) {
      // Stop pulling and refuse — never accumulate past the cap.
      await reader.cancel().catch(() => {});
      throw new Error(`[y-solid] resource ${url} exceeds max size (> ${cap} bytes); refused`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
