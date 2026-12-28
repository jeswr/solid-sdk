// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/**
 * Opening Media from another app froze the tab: React began the render again and again (each time
 * with a new session, as the provider makes one while it renders), every try wrote the samples,
 * and every write made all of them read the whole shelf again.
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { type ReactNode, Suspense, use, useMemo } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { sampleMedia } from "../../src/apps/media/demo/sample";
import type { PodSession } from "../../src/lib/session/pod-session";
import { countedPod } from "../open-round-trips";

const current = vi.hoisted(() => ({ make: undefined as undefined | (() => unknown) }));
vi.mock("next/navigation", async () => {
  const { address } = await import("./address");
  return {
    usePathname: () => "/media",
    useSearchParams: () => new URLSearchParams(),
    useRouter: () => address,
  };
});
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  // As the shell's provider does it: a render that React gives up takes its session with it.
  PodSessionGate: ({ children }: { children: (session: unknown) => ReactNode }) =>
    children(useMemo(() => current.make?.(), [])),
}));

import { MediaApp } from "../../src/apps/media/components/media-app";

afterEach(cleanup);
const idle = (ms = 400) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** Counts requests by method, as the pod sees them. */
async function openPod() {
  const { counted, pod, session } = await countedPod();
  const requests = (method: string, path: string) =>
    counted.trips
      .flat()
      .filter((request) => request.startsWith(`${method} `) && request.includes(path)).length;
  const reads = () => counted.trips.flat().filter((request) => request.startsWith("GET ")).length;
  return { counted, pod, session, requests, reads };
}

it("writes the samples once, however often React begins the render again", async () => {
  const { session, requests, reads } = await openPod();
  const sessions: PodSession[] = [];
  current.make = () => {
    sessions.push(session());
    return sessions.at(-1);
  };
  // Something beside Media that is not ready yet, thirty times over.
  const parts = Array.from({ length: 30 }, (_, index) => ({
    index,
    ready: new Promise<void>((resolve) => setTimeout(resolve, (index + 1) * 20)),
  }));
  function Late({ rest }: { rest: typeof parts }) {
    const [part, ...others] = rest;
    if (!part) return null;
    use(part.ready);
    return <Late rest={others} />;
  }
  const container = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    render(
      <Suspense>
        <MediaApp />
        <Late rest={parts} />
      </Suspense>,
      { container },
    );
  });
  await waitFor(() => expect(container.querySelectorAll("article").length).toBeGreaterThan(5), {
    timeout: 15_000,
  });
  await idle();
  // Without tries that React gave up, this would prove nothing.
  expect(sessions.length).toBeGreaterThan(1);
  const samples = sampleMedia(new Date()).length;
  expect(requests("POST", "/media/")).toBe(samples);
  // The other three are the sample list, and the permissions of the two new folders.
  expect(requests("PUT", "/media/")).toBeLessThanOrEqual(samples + 3);
  // The check for samples, what each save reads back, and at most two reloads.
  expect(reads()).toBeLessThan(samples * 8);
});

it("reads nothing for a change in another app, and a burst of its own changes at most twice", async () => {
  const { counted, session, requests } = await openPod();
  let announce: (url: string) => void = () => {};
  const root = session().storageUrl;
  current.make = () => ({
    ...session("solid"),
    subscribe: (listener: (url: string) => void) => {
      announce = listener;
      return () => {};
    },
  });
  // The samples first, as another visit left them.
  const demo = session();
  const { createMediaRepository } = await import("@jeswr/solid-media-log");
  const { ensureMediaSample } = await import("../../src/apps/media/demo/sample");
  await ensureMediaSample(
    await createMediaRepository({
      knownSolid: true,
      fetch: demo.fetch,
      storage: root,
      webId: demo.webId,
    }),
    "demo",
    new Date(),
    demo.webId,
  );
  const view = render(<MediaApp />);
  await waitFor(
    () => expect(view.container.querySelectorAll("article").length).toBeGreaterThan(5),
    {
      timeout: 15_000,
    },
  );
  await idle();
  counted.reset();
  for (let change = 0; change < 50; change++) announce(`${root}tasks/${change}.ttl`);
  await idle();
  expect(counted.trips.flat()).toEqual([]);
  for (let change = 0; change < 200; change++) announce(`${root}media/${change}.ttl`);
  await idle(800);
  expect(requests("GET", "/media/ ") + requests("GET", "/media/")).toBeGreaterThan(0);
  const listings = counted.trips.flat().filter((request) => /^GET \S*\/media\/$/.test(request));
  expect(listings.length).toBeLessThanOrEqual(2);
});
