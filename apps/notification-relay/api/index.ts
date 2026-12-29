// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import type { IncomingMessage, ServerResponse } from "node:http";
import { productionRelay } from "../src/config.js";
import { ioredisConnector } from "../src/redis-client.js";

let relay: ReturnType<typeof productionRelay> | undefined;
/** Vercel Node function; preserves raw bytes for Content-Digest verification. */
export default function handler(request: IncomingMessage, response: ServerResponse) {
  relay ??= productionRelay(process.env, { redis: ioredisConnector() });
  return relay.handler(request, response);
}
