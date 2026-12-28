// AUTHORED-BY GPT-6.3 Astra
import { createAccessClient } from "@jeswr/pod-access";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ContactSharing } from "../src/apps/contacts/components/contact-sharing";
import * as reader from "../src/apps/contacts/state/shared-items";
import {
  directShares,
  SHARING_REQUESTS,
  sharedItems,
} from "../src/apps/contacts/state/shared-items";
import type { AgentRow, PermissionsSnapshot } from "../src/apps/home/lib/permissions/types";
import * as caps from "../src/apps/home/state/caps";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/types";
import { act, click, deferred, mount } from "./drive-ui-dom";

vi.mock("next/link", () => ({
  default: ({
    href,
    prefetch,
    children,
  }: {
    href: string;
    prefetch: boolean;
    children: ReactNode;
  }) => (
    <a href={href} data-prefetch={String(prefetch)}>
      {children}
    </a>
  ),
}));

const BOB = "https://bob.demo.pod/profile/card#me";
const session = (fetch: typeof globalThis.fetch): PodSession => ({
  mode: "demo",
  fetch,
  webId: DEMO_WEBID,
  storageUrl: DEMO_ROOT,
  displayName: "Alice",
  subscribe: () => () => {},
  reset: async () => {},
});

afterEach(() => vi.restoreAllMocks());

it("checks only on request, reads the demo's real shared folder and keeps Permissions one click away", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(1000) });
  const fetch = vi.fn(pod.fetch);
  const view = await mount(
    <ContactSharing name="Bob Meadow" webId={BOB} session={session(fetch)} />,
  );
  const link = view.host.querySelector("a");
  expect(link?.getAttribute("href")).toBe(`/permissions/a/${encodeRef(BOB)}`);
  expect(link?.dataset.prefetch).toBe("false");
  expect(fetch).not.toHaveBeenCalled();
  const show = view.host.querySelector("button") as HTMLButtonElement;
  expect(show.textContent).toBe("Show shared items");
  await click(show);
  await vi.waitFor(
    async () => {
      await act(async () => {});
      expect(view.host.querySelector(".con-shared-items li")?.textContent).toContain("Work");
    },
    { timeout: 5000 },
  );
  expect(view.host.textContent).toContain("Can see");
  expect(view.host.textContent).not.toContain("sunset.png");
  expect(view.host.textContent).not.toContain("Activity");
  expect(fetch.mock.calls.length).toBeLessThanOrEqual(SHARING_REQUESTS);
  for (const [url, init] of fetch.mock.calls) {
    expect(String(url)).toMatch(/^https:\/\/alice\.demo\.pod\//);
    expect(["GET", "HEAD"]).toContain(init?.method ?? "GET");
  }
  expect(show.getAttribute("aria-expanded")).toBe("true");
  await click(show);
  expect(view.host.querySelector(".con-shared-items")).toBeNull();
});

it("only names the person's own shares, without overstating a conditional rule or an incomplete check", () => {
  const row = (kind: AgentRow["kind"], id: string): AgentRow => ({
    key: kind,
    kind,
    id,
    lines: Array.from({ length: 5 }, (_, index) => ({
      key: `${kind}-${index}`,
      dataType: undefined,
      domainId: "other",
      role: "viewer",
      modes: ["read"],
      inherited: false,
      ...(index === 0 && {
        conditions: [{ kind: "origin" as const, origin: "https://app.example" }],
      }),
      resources: [
        {
          url: `${DEMO_ROOT}drive/${kind}-${index}.txt`,
          modes: ["read"],
          isContainer: false,
          inherited: false,
          node: "",
          source: "",
        },
      ],
    })),
  });
  const snapshot: PermissionsSnapshot = {
    rows: [row("app", BOB), row("group", BOB), row("person", BOB)],
    summary: { apps: 1, people: 1, publicItems: 0 },
    failures: [{ url: DEMO_ROOT, reason: "forbidden" }],
    truncated: false,
  };
  const found = directShares(snapshot, BOB, DEMO_ROOT);
  expect(found.items.map(({ key }) => key)).toEqual([
    "person-0",
    "person-1",
    "person-2",
    "person-3",
  ]);
  expect(found.items[0]?.access).toBe("Check the details in Permissions");
  expect(found).toMatchObject({ partial: true, forbidden: true, more: true });
  expect(
    directShares(
      { ...snapshot, failures: [], truncated: true },
      "https://else.example/#me",
      DEMO_ROOT,
    ),
  ).toEqual({ partial: true, forbidden: false, items: [], more: false });
});

it("uses the advertised grant service on LWS and never guesses missing support", async () => {
  const storage = createMemoryStorage({ protocol: "lws", root: DEMO_ROOT });
  const storageId = "https://storage.example/";
  const fetch = vi.fn();
  vi.spyOn(caps, "discoverCaps").mockResolvedValue({ storage, storageId, flags: {} });
  const read = () => sharedItems(session(fetch), BOB, new AbortController().signal);
  await expect(read()).rejects.toThrow("Sharing isn't available");
  const grants = await storage.create(DEMO_ROOT, null, { kind: "container" });
  const note = await storage.create(DEMO_ROOT, "hello", { contentType: "text/plain" });
  storage.features.accessControl = {
    state: "available",
    evidence: "fixture",
    detail: { model: "odrl-grants" },
  };
  storage.features.accessGrants = {
    state: "available",
    evidence: "fixture",
    detail: { endpoint: grants.url, profiles: ["https://www.w3.org/ns/lws#AccessProfile"] },
  };
  await createAccessClient({ storage, storageId }).share(
    note.url,
    { agent: BOB, modes: ["read"] },
    {},
  );
  const found = await read();
  expect(found.items).toHaveLength(1);
  expect(found.items[0]?.access).toBe("Can see");
  expect(found.partial).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it("reports refused access instead of an empty list and lets the person retry", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 403 }));
  const view = await mount(<ContactSharing name="Bob" webId={BOB} session={session(fetch)} />);
  const show = view.host.querySelector("button") as HTMLButtonElement;
  await click(show);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(view.host.textContent).toContain("You don't have access");
  });
  expect(view.host.textContent).not.toContain("No items");
  const first = fetch.mock.calls.length;
  await click(view.host.querySelector(".con-shared-items button") as HTMLButtonElement);
  await vi.waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(first));
  expect(document.activeElement).toBe(show);
});

it("lets go of a check when leaving the card before the answer", async () => {
  const waiting = deferred<Response>();
  const fetch = vi.fn<typeof globalThis.fetch>(() => waiting.promise);
  const view = await mount(<ContactSharing name="Bob" webId={BOB} session={session(fetch)} />);
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  const signal = fetch.mock.calls[0]?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  await view.unmount();
  expect(signal?.aborted).toBe(true);
  waiting.resolve(new Response(null, { status: 403 }));
});

it("doesn't begin discovery for a check dropped while the reader was loading", async () => {
  const discover = vi.spyOn(caps, "discoverCaps");
  const signal = AbortSignal.abort();
  await expect(sharedItems(session(vi.fn()), BOB, signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(discover).not.toHaveBeenCalled();
});

it("keeps shared items private if the account changes during a check", async () => {
  let active = true;
  const pod = { ...session(vi.fn()), active: () => active };
  const late = deferred<reader.DirectShares>();
  const check = vi.spyOn(reader, "sharedItems").mockReturnValueOnce(late.promise);
  const view = await mount(<ContactSharing name="Bob" webId={BOB} session={pod} />);
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
  active = false;
  await act(() =>
    late.resolve({
      items: [{ name: "Private meeting", key: "1", access: "Read" }],
      more: false,
      partial: false,
      forbidden: false,
    }),
  );
  expect(view.host.textContent).not.toContain("Private meeting");
});

it("stops a long check, retries and keeps a late result out of the new list", async () => {
  const late = deferred<reader.DirectShares>();
  const empty = { items: [], more: false, partial: false, forbidden: false };
  const check = vi
    .spyOn(reader, "sharedItems")
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(empty);
  const view = await mount(<ContactSharing name="Bob" webId={BOB} session={session(vi.fn())} />);
  const toggle = view.host.querySelector("button") as HTMLButtonElement;
  vi.useFakeTimers();
  try {
    await click(toggle);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    expect(view.host.textContent).toContain("Checking what you share");
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(check.mock.calls[0]?.[2].aborted).toBe(true);
    expect(view.host.textContent).toContain("Couldn't check what you share");
    expect(view.host.textContent).not.toContain("No items");
    await click(view.host.querySelector(".con-shared-items button") as HTMLButtonElement);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(view.host.textContent).toContain("No items found for this account.");
    });
    expect(document.activeElement).toBe(toggle);
    await act(async () => late.resolve({ ...empty, partial: true, forbidden: true }));
    expect(view.host.textContent).not.toContain("You don't have access");
    expect(view.host.textContent).toContain("No items found for this account.");
  } finally {
    vi.useRealTimers();
  }
});
