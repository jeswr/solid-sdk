// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { afterEach, expect, it, vi } from "vitest";
import { GET, OPTIONS, POST } from "../api/shop.ts";
import { NOTICE } from "../src/shop.ts";

afterEach(() => vi.unstubAllEnvs());

it("serves the Vercel function on the original or rewritten URL", async () => {
  const origin = "https://test-shop.example";
  const errand = "https://errand.example";
  const { privateJwk } = await generateSigningKey();
  vi.stubEnv("ERRAND_SHOP_ORIGIN", origin);
  vi.stubEnv("ERRAND_SHOP_ALLOWED_ORIGINS", errand);
  vi.stubEnv("ERRAND_SHOP_PAYTO", `0x${"11".repeat(20)}`);
  vi.stubEnv("ERRAND_SHOP_SIGNING_JWK", JSON.stringify(privateJwk));
  vi.stubEnv("ERRAND_SHOP_FACILITATOR_URL", "http://127.0.0.1:8989");

  const original = await GET(new Request(`${origin}/.well-known/errand-shop.json`));
  const rewritten = await GET(
    new Request(`${origin}/api/shop?__errand_route=.well-known/errand-shop.json`),
  );
  expect(original.status).toBe(200);
  expect(rewritten.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(await rewritten.json()).toEqual(await original.json());
  const quoted = await POST(
    new Request(`${origin}/api/shop?__errand_route=api/orders/sticker`, {
      method: "POST",
      headers: { Origin: errand },
    }),
  );
  expect(quoted.status).toBe(402);
  expect(quoted.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
  expect(await quoted.json()).toMatchObject({ notice: NOTICE });
  const preflight = await OPTIONS(
    new Request(`${origin}/api/orders/sticker?__errand_route=api/orders/sticker`, {
      method: "OPTIONS",
      headers: { Origin: errand, "Access-Control-Request-Method": "POST" },
    }),
  );
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(errand);
  const invalid = await GET(
    new Request(`${origin}/api/catalogue?__errand_route=api/orders/sticker`),
  );
  expect(invalid.status).toBe(404);
  expect(await invalid.json()).toMatchObject({ notice: NOTICE });
});
