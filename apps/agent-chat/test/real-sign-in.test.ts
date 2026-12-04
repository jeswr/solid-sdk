// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { expect, it, vi } from "vitest";
import { isTestModeIssuer, waitForCode } from "../src/real-sign-in.js";

it("detaches the popup opener before navigating and retrieves the callback with the retained handle", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setInterval: globalThis.setInterval });
  const authorization = new URL("https://issuer.example/authorize");
  const callback = new URL("https://errand.example/errand-auth-callback.html");
  const returned = `${callback.href}?code=example&state=example`;
  const popup = {
    opener: {},
    location: {
      href: "about:blank",
      replace: vi.fn((href: string) => {
        expect(popup.opener).toBeNull();
        popup.location.href = href;
      }),
    },
    closed: false,
    history: { replaceState: vi.fn() },
    close: vi.fn(),
  };
  try {
    const code = waitForCode(
      popup as unknown as Window,
      authorization,
      callback,
      new AbortController().signal,
    );
    expect(popup.location.replace).toHaveBeenCalledExactlyOnceWith(authorization.href);
    popup.location.href = returned;
    await vi.advanceTimersByTimeAsync(200);
    await expect(code).resolves.toBe(returned);
    expect(popup.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", callback.href);
    expect(popup.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it("allows only issuers whose origins the worker checks", () => {
  const pod = "https://pod.example";
  const issuer = "https://issuer.example";
  expect(isTestModeIssuer(`${pod}/issuer`, pod)).toBe(true);
  expect(isTestModeIssuer(`${issuer}/oidc`, pod, issuer)).toBe(true);
  expect(isTestModeIssuer(`${issuer}/oidc`, pod)).toBe(false);
  expect(isTestModeIssuer("https://shop.example/oidc", pod, issuer)).toBe(false);
});
