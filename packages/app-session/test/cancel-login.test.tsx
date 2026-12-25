// AUTHORED-BY Claude Opus 5.5
// Pins sst-ris3: `cancelLogin` abandons an in-flight lookup or login without an error or a
// sign-out, and `LoginScreen as="div"` renders the card without a `main` landmark.
import type { Identity } from "@jeswr/pod-auth";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, fakePodAuth, ISSUER, identity, WEB_ID } from "../src/testing";

const seams = vi.hoisted(() => ({ publicFetch: vi.fn<typeof fetch>() }));
vi.mock("../src/pod-auth", async (original) => ({
  ...(await original<typeof import("../src/pod-auth")>()),
  publicFetch: seams.publicFetch,
}));

import { LoginScreen } from "../src/LoginScreen";
import { type SessionContextValue, SessionProvider, useSession } from "../src/SessionProvider";

let session: SessionContextValue;
function Observer() {
  session = useSession();
  return null;
}
function mount(fake = fakePodAuth(), as?: "main" | "div") {
  const view = render(
    <SessionProvider getPodAuth={async () => fake.auth} appName="T" auth={fake.auth}>
      <Observer />
      <LoginScreen appName="T" homeIdp={ISSUER} homeIdpName="Home provider" as={as} />
    </SessionProvider>,
  );
  return { ...view, ...fake };
}
async function ready() {
  await waitFor(() => expect(session.ready).toBe(true));
}
function submitWebId(value: string) {
  const form = screen.getByRole("form", { name: "Sign in with your account ID" });
  fireEvent.change(within(form).getByRole("textbox"), { target: { value } });
  fireEvent.submit(form);
}
/** A lookup that never answers, recording the signal of each request it makes. */
const lookupSignals: AbortSignal[] = [];
beforeEach(() => {
  lookupSignals.length = 0;
  localStorage.clear();
  seams.publicFetch.mockImplementation((input, init) => {
    lookupSignals.push(
      (init?.signal ?? (input instanceof Request ? input.signal : null)) as AbortSignal,
    );
    return new Promise<Response>(() => {});
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("cancelLogin", () => {
  it("abandons an address lookup: aborts it, clears pending, shows no error, signs no one out", async () => {
    const { auth } = mount();
    await ready();
    submitWebId(WEB_ID);
    await waitFor(() => expect(lookupSignals.length).toBeGreaterThan(0));
    expect(session.pending).toMatchObject({ kind: "webid", key: WEB_ID });
    act(() => session.cancelLogin());
    const signals = lookupSignals.filter(Boolean);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(session.pending).toBeNull();
    // The aborted lookup's rejection settles later; it must not surface "Sign-in was cancelled."
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(session.error).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(auth.login).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
    // The card is usable again at once.
    await act(async () => session.loginWithIssuer(ISSUER));
    expect(auth.login).toHaveBeenCalledTimes(1);
    expect(session.webId).toBe(WEB_ID);
  });

  it("abandons a provider login: aborts its signal and ignores a late success or failure", async () => {
    const fake = fakePodAuth();
    const first = deferred<Identity>();
    const second = deferred<Identity>();
    fake.auth.login.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    mount(fake);
    await ready();
    let attempt!: Promise<void>;
    act(() => {
      attempt = session.loginWithIssuer(ISSUER);
    });
    await waitFor(() => expect(fake.auth.login).toHaveBeenCalledTimes(1));
    const signal = fake.auth.login.mock.calls[0]?.[1]?.signal;
    act(() => session.cancelLogin());
    expect(signal?.aborted).toBe(true);
    expect(session.pending).toBeNull();
    await act(async () => {
      first.resolve(identity);
      await attempt;
    });
    expect(session.webId).toBeNull();
    expect(session.recentProviders).toEqual([]);

    act(() => {
      attempt = session.loginWithIssuer(ISSUER);
    });
    await waitFor(() => expect(fake.auth.login).toHaveBeenCalledTimes(2));
    act(() => session.cancelLogin());
    await act(async () => {
      second.reject(new DOMException("aborted", "AbortError"));
      await attempt;
    });
    expect(session.error).toBeNull();
    expect(session.pending).toBeNull();
    expect(fake.auth.logout).not.toHaveBeenCalled();
  });

  it("does nothing when no sign-in is in flight, keeping an earlier error", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockRejectedValue(new Error("offline"));
    mount(fake);
    await ready();
    const before = session.error;
    expect(before).toMatch(/restore/);
    act(() => session.cancelLogin());
    expect(session.error).toBe(before);
    expect(fake.auth.logout).not.toHaveBeenCalled();
  });

  it("keeps a signed-in session: cancelling with nothing in flight never signs out", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    mount(fake);
    await waitFor(() => expect(session.webId).toBe(WEB_ID));
    act(() => session.cancelLogin());
    expect(session.webId).toBe(WEB_ID);
    expect(fake.auth.logout).not.toHaveBeenCalled();
  });
});

describe("LoginScreen wrapper", () => {
  it("is a main landmark by default", async () => {
    mount();
    await ready();
    expect(screen.getByRole("main")).toHaveClass("login-screen");
  });

  it('renders inside a host landmark without its own main when as="div"', async () => {
    const { container } = mount(undefined, "div");
    await ready();
    expect(screen.queryByRole("main")).not.toBeInTheDocument();
    expect(container.querySelector("div.login-screen")).not.toBeNull();
    expect(screen.getByRole("group", { name: "T sign-in" })).toBeInTheDocument();
  });
});
