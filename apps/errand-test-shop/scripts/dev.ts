// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { createServer } from "node:http";
import { GET as handle } from "../api/shop.ts";
import { shopError } from "../src/shop.ts";

function localOrigin(): URL {
  try {
    const origin = new URL(process.env.ERRAND_SHOP_ORIGIN ?? "");
    if (
      origin.protocol === "http:" &&
      origin.port &&
      ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
    )
      return origin;
  } catch {
    // Reject the configuration without printing environment values.
  }
  throw new Error("Set ERRAND_SHOP_ORIGIN to a loopback HTTP origin with a port");
}
const origin = localOrigin();
const server = createServer(async (incoming, outgoing) => {
  incoming.resume();
  let response: Response;
  try {
    const url = new URL(incoming.url ?? "/", origin);
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    response = await handle(new Request(url, { method: incoming.method, headers }));
  } catch {
    response = shopError("Invalid request", 400);
  }
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  outgoing.end(incoming.method === "HEAD" ? undefined : await response.text());
});
server.listen(Number(origin.port), origin.hostname.replace(/^\[|\]$/g, ""), () => {
  console.log("Errand test shop listening on loopback");
});
