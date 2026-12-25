// AUTHORED-BY Claude Opus 5.6
// In a browser, a manual redirect arrives as an opaque response: type "opaqueredirect", status 0,
// no headers. Both guards treat it as the redirect it is.
import { describe, expect, it, vi } from "vitest";
import {
  createGuardedFetch,
  createPodScopedFetch,
  PodScopeError,
  RedirectRefusedError,
  refuseRedirects,
  SsrfError,
} from "../src/index.js";

function opaqueRedirect(): Response {
  const response = new Response(null);
  Object.defineProperties(response, {
    status: { value: 0 },
    type: { value: "opaqueredirect" },
    ok: { value: false },
  });
  return response;
}

const url = "https://pod.example/a/x?token=secret";

describe.each([
  [
    "createGuardedFetch",
    SsrfError,
    (fetch: typeof globalThis.fetch, allowedContentTypes?: string[]) =>
      createGuardedFetch({
        fetch,
        dnsLookup: null,
        requireDnsPinning: false,
        allowUnresolvedHosts: true,
        ...(allowedContentTypes ? { allowedContentTypes } : {}),
      }),
  ],
  [
    "createPodScopedFetch",
    PodScopeError,
    (fetch: typeof globalThis.fetch) => createPodScopedFetch("https://pod.example/a/", { fetch }),
  ],
] as const)("%s and a browser's opaque redirect", (_name, ErrorClass, create) => {
  it.each(["error", "follow", undefined] as const)("rejects in mode %s", async (redirect) => {
    const fetch = vi.fn(async () => opaqueRedirect());
    const rejection = await create(fetch)(url, redirect ? { redirect } : {}).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(rejection).toBeInstanceOf(ErrorClass);
    expect((rejection as Error).message).toMatch(/redirect/i);
    expect((rejection as Error).message).not.toContain("secret");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("returns it in mode manual, even with a content-type allowlist", async () => {
    const redirect = opaqueRedirect();
    const response = await create(async () => redirect, ["text/turtle"])(url, {
      redirect: "manual",
    });
    expect(response).toBe(redirect);
  });

  it("lets refuseRedirects see and refuse it", async () => {
    const guarded = refuseRedirects(create(async () => opaqueRedirect()));
    await expect(guarded(url)).rejects.toBeInstanceOf(RedirectRefusedError);
  });
});
