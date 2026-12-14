// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { AuthEvent, AuthEventType, Identity, PodAuth } from "@jeswr/pod-auth";
import type { RenderResult, act as reactAct } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "./profile.js";
import type { SessionProviderProps } from "./SessionProvider.js";

export const WEB_ID = "https://alice.example/profile/card#me";
export const ISSUER = "https://provider.example/";
export const POD_ROOT = "https://storage.example/alice/";
export const identity: Identity = {
  webId: WEB_ID,
  issuer: ISSUER,
  subject: WEB_ID,
  clientId: "https://app.example/clientid.jsonld",
  protocol: "solid-oidc",
  storages: [POD_ROOT],
};

export function deferred<T>() {
  return Promise.withResolvers<T>();
}

export function fakePodAuth() {
  const listeners = new Map<AuthEventType, Set<(event: AuthEvent) => void>>();
  // Keep each event's subscriber set stable across repeated subscriptions.
  const subscribers = (type: AuthEventType) => {
    let handlers = listeners.get(type);
    if (!handlers) {
      handlers = new Set();
      listeners.set(type, handlers);
    }
    return handlers;
  };
  const emit = (type: AuthEventType, value: Identity | null) => {
    for (const handler of listeners.get(type) ?? [])
      handler({ type, identity: value, timestamp: Date.now() });
  };
  const podFetch = vi.fn<typeof fetch>(async () => new Response("private files"));
  const auth = {
    fetch: podFetch,
    nonInteractiveFetch: vi.fn<typeof fetch>(async () => new Response("private files")),
    // Account-pinned reads share the fetch mock so existing assertions keep covering them.
    fetchFor: vi.fn<PodAuth["fetchFor"]>(() => podFetch),
    restore: vi.fn<PodAuth["restore"]>(async () => null),
    remembered: vi.fn<PodAuth["remembered"]>(async () => []),
    retireIfOwnedBy: vi.fn<PodAuth["retireIfOwnedBy"]>(async () => ({
      retired: false,
      reason: "no-grant",
    })),
    login: vi.fn<PodAuth["login"]>(async () => {
      emit("login", identity);
      return identity;
    }),
    logout: vi.fn<PodAuth["logout"]>(async () => {
      emit("logout", null);
    }),
    identity: vi.fn<PodAuth["identity"]>(async () => null),
    on: vi.fn<PodAuth["on"]>((type, handler) => {
      const handlers = subscribers(type);
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    }),
  } satisfies PodAuth;
  return { auth, emit, listeners };
}

/**
 * Register the standalone host contract in a Vitest/jsdom suite. Supply the host's
 * own renderer and act so /testing needs no React runtime for non-React consumers.
 * Mark the mocked private view and host spinner with test IDs "browser" and "loading".
 */
export function describeSessionHeader({
  appName,
  loginName,
  act,
  renderApp,
}: {
  appName: string;
  loginName: string;
  act: typeof reactAct;
  renderApp: (props: Omit<SessionProviderProps, "children">) => RenderResult;
}) {
  const profile: Profile = {
    webId: WEB_ID,
    name: "Alice Example",
    storages: [POD_ROOT],
    oidcIssuers: [ISSUER],
  };
  const mount = (restore: Promise<typeof identity | null>, readProfile = async () => profile) => {
    const { auth } = fakePodAuth();
    auth.restore.mockReturnValue(restore);
    const view = renderApp({ appName, getPodAuth: async () => auth, readProfile });
    return { view, auth };
  };

  describe(`${appName} session gate and account control`, () => {
    afterEach(() => {
      document.documentElement.removeAttribute("data-solid-extension");
      delete (window as Window & { solid?: unknown }).solid;
      vi.unstubAllEnvs();
    });

    it("shows the app title and account menu without the extension", async () => {
      const { view } = mount(Promise.resolve(identity));
      await view.findByTestId("browser");
      expect(view.container.querySelector("header .app-brand")?.textContent).toBe(appName);
      expect(view.getByRole("button", { name: "Account menu" })).toBeInTheDocument();
      expect(view.queryByRole("button", { name: "Sign out" })).toBeNull();
    });

    it("keeps feedback and working sign-out when the extension owns the menu", async () => {
      document.documentElement.setAttribute("data-solid-extension", "1");
      const { view, auth } = mount(Promise.resolve(identity));
      await view.findByTestId("browser");
      expect(view.queryByRole("button", { name: "Account menu" })).toBeNull();
      expect(view.getByRole("button", { name: /feedback/i })).toBeInTheDocument();
      await act(async () => view.getByRole("button", { name: "Sign out" }).click());
      expect(auth.logout).toHaveBeenCalledTimes(1);
      await view.findByRole("heading", { name: "Sign in" });
      expect(view.queryByTestId("browser")).toBeNull();
    });

    it("uses the host loading renderer through restore and profile lookup", async () => {
      const restore = deferred<typeof identity | null>();
      const lookup = deferred<Profile>();
      const { view } = mount(restore.promise, () => lookup.promise);
      const spinner = await view.findByText("Restoring your session…");
      expect(view.getByTestId("loading")).toBe(spinner);
      expect(view.getByRole("status")).toBe(spinner);
      expect(view.queryByTestId("browser")).toBeNull();
      expect(view.queryByRole("heading", { name: "Sign in" })).toBeNull();
      expect(
        view.container.querySelector(
          "main.login-screen[data-loading=true] > section.login-card > h1 + p.login-sub",
        ),
      ).toContainElement(spinner);
      expect(view.getByRole("heading", { level: 1, name: appName })).toBeInTheDocument();
      await act(async () => restore.resolve(identity));
      expect(view.getByRole("status")).toHaveTextContent("Loading your account…");
      expect(view.queryByTestId("browser")).toBeNull();
      await act(async () => lookup.resolve(profile));
      expect(await view.findByTestId("browser")).toBeInTheDocument();
      expect(view.queryByRole("status")).toBeNull();
    });

    it("shows the configured login when restore finds no session", async () => {
      vi.stubEnv("VITE_HOME_IDP", "https://home.example/");
      vi.stubEnv("VITE_HOME_IDP_NAME", "Test home provider");
      const { view } = mount(Promise.resolve(null));
      expect(await view.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
      expect(view.getByRole("group", { name: `${loginName} sign-in` })).toBeEnabled();
      expect(view.getByRole("button", { name: /Test home provider/ })).toBeInTheDocument();
      expect(view.queryByTestId("browser")).toBeNull();
      expect(view.queryByRole("status")).toBeNull();
    });
  });
}
