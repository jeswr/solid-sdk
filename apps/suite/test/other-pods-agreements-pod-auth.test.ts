// AUTHORED-BY Claude Opus 5.6
// Kept agreements over the shell's Solid backend and pod-auth itself: what one agreement allows
// ends with that agreement, whatever else was agreed to beside it.
import { createAccountManager } from "@jeswr/pod-auth/accounts";
import { createMemoryStore, createMockOp } from "@jeswr/pod-auth/testing";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OpenSharedLink } from "../src/components/open-shared-link";
import { isAllowed, withdrawAgreement } from "../src/lib/other-pods/agreements";
import { sharedTransport } from "../src/lib/other-pods/transport";
import type { PodSession } from "../src/lib/session/pod-session";
import { SolidBackend } from "../src/shell/session/solid-backend";

type Solid = Extract<PodSession, { mode: "solid" }>;
const FOLDER = "https://alice.example/trips/walk/";
const FILE = `${FOLDER}trip.ttl`;
const OTHER = `${FOLDER}flight.ttl`;

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("location", new URL("https://app.example/"));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** A page of a person who is signed in through the shell, and what its requests to Alice carried. */
async function page() {
  const op = createMockOp({ protectedUrls: [FOLDER] });
  const transport = vi.fn<typeof fetch>((input, init) => op.fetch(new Request(input, init)));
  vi.stubGlobal("fetch", transport);
  const backend = new SolidBackend({
    createManager: (options) =>
      createAccountManager({
        ...options,
        clientId: op.clientId,
        redirectUri: op.redirectUri,
        storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
      }),
    resolveTarget: async (webId) => ({ kind: "webid", webId }),
    publicFetch: transport,
    isNativeApp: () => false,
    openPopup: () => ({ getCode: op.getCode, close: vi.fn() }),
  });
  const account = await backend.signIn({ webId: op.webId as string });
  const grantResource: NonNullable<Solid["grantResource"]> = (url, options) =>
    backend.grantResource(account, url, options);
  const session = {
    mode: "solid",
    webId: account.webId,
    storageUrl: account.storageUrl,
    fetch: backend.fetchFor(account),
    publicFetch: transport,
    grantResource,
  } as unknown as Solid;
  return {
    session,
    get: async (url: string) => (await sharedTransport(session)(url)).status,
    /** The person presses "Open with your account" for this address. */
    press: async (url: string) => {
      const opened = vi.fn();
      const button = OpenSharedLink({
        grant: grantResource,
        addresses: [url],
        kind: "file",
        keep: { session, item: { url, kind: "file" } },
        onGranted: opened,
      }) as ReactElement<{ open: () => Promise<void> }>;
      await button.props.open();
      expect(opened).toHaveBeenCalledOnce();
    },
  };
}

it("ends a folder's agreement for all but a file in it that was agreed to before", async () => {
  await (await page()).press(FILE);
  const next = await page();
  await next.press(FOLDER);
  expect(isAllowed(next.session, FILE)).toBe(false);
  expect(await next.get(FILE)).toBe(200);
  expect(isAllowed(next.session, FILE)).toBe(true);
  expect(await next.get(OTHER)).toBe(200);
  withdrawAgreement(next.session, FOLDER);
  expect(await next.get(OTHER)).toBe(401);
  expect(await next.get(FILE)).toBe(200);
  withdrawAgreement(next.session, FILE);
  expect(isAllowed(next.session, FILE)).toBe(false);
  expect(await next.get(FILE)).toBe(401);
});

it("ends a folder's agreement for all but a file in it that was agreed to since", async () => {
  const here = await page();
  await here.press(FOLDER);
  await here.press(FILE);
  expect(await here.get(OTHER)).toBe(200);
  withdrawAgreement(here.session, FOLDER);
  expect(await here.get(OTHER)).toBe(401);
  expect(await here.get(FILE)).toBe(200);
});
