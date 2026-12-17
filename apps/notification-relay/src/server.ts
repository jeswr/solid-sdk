// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { createServer } from "node:http";
import { productionRelay } from "./config.js";
import { ioredisConnector } from "./redis-client.js";

const relay = productionRelay(process.env, { redis: ioredisConnector() });
try {
  // A configured shared store that does not answer stops startup before a listener opens.
  await relay.checkStore();
} catch {
  relay.close();
  throw new Error("Relay store is unavailable");
}
const server = createServer(relay.handler);
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    relay.close();
    server.close();
  });
