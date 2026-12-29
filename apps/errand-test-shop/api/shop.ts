// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { createShop, shopError } from "../src/shop.ts";

let shop: ReturnType<typeof createShop> | undefined;

async function handle(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    // Vercel rewrites to the function. Use the captured route if the runtime supplies the
    // destination URL, and require it to agree if the runtime supplies the original URL.
    const routes = url.searchParams.getAll("__errand_route");
    if (routes.length === 1 && [...url.searchParams.keys()].length === 1) {
      const route = `/${routes[0]}`;
      if (route.startsWith("//") || (url.pathname !== "/api/shop" && url.pathname !== route))
        return shopError("Resource not found", 404);
      url.pathname = route;
      url.search = "";
      request = new Request(url, { method: request.method, headers: request.headers });
    }
    shop ??= createShop(process.env);
    return (await shop)(request);
  } catch {
    return shopError("Shop unavailable", 503);
  }
}

export const GET = handle;
export const POST = handle;
export const OPTIONS = handle;
export const HEAD = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
