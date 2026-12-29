// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PodSession } from "../../src/lib/session/pod-session";
import { countedPod, repeatedReads } from "../open-round-trips";

const current = vi.hoisted(() => ({ session: undefined as unknown, connection: "online" }));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const { address } = await import("./address");
  const useAddress = () =>
    useSyncExternalStore(
      address.subscribe,
      () => address.current,
      () => address.current,
    );
  return {
    usePathname: () => useAddress().split("?")[0],
    useSearchParams: () => new URLSearchParams(useAddress().split("?")[1]),
    useRouter: () => address,
  };
});
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => current.connection }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  PodSessionGate: ({ children }: { children: (session: unknown) => ReactNode }) =>
    children(current.session),
}));

import { MediaApp } from "../../src/apps/media/components/media-app";

afterEach(cleanup);
const idle = () => new Promise((resolve) => setTimeout(resolve, 400));

it.each([
  "demo",
  "solid",
] as const)("reopens a %s media library in a few round trips, reading each file once", async (mode) => {
  const { counted, session } = await countedPod();
  const open = async (next: PodSession) => {
    current.session = next;
    const view = render(<MediaApp />);
    await waitFor(
      () => expect(view.container.querySelectorAll("article").length).toBeGreaterThan(5),
      {
        timeout: 15_000,
      },
    );
    return view;
  };
  (await open(session())).unmount();
  // Registration in the Type Index finishes behind the content.
  await idle();

  counted.reset();
  await open(session(mode));
  const trips = [...counted.trips];
  await idle();
  expect(repeatedReads(trips)).toEqual([]);
  expect(trips.length).toBeLessThanOrEqual(10);
});

it("loads once when it opens, online or offline, and again on reconnecting", async () => {
  const { counted, session } = await countedPod();
  const listings = () =>
    counted.trips
      .flat()
      .filter((request) => request.endsWith("/media/") && request.startsWith("GET")).length;
  current.session = session("solid");
  render(<MediaApp />);
  // The first opening is over once nothing more is asked, however busy the machine is.
  for (let seen = -1; seen !== counted.trips.length || !seen; await idle())
    seen = counted.trips.length;
  cleanup();
  counted.reset();
  current.session = session("solid");
  current.connection = "offline";
  const view = render(<MediaApp />);
  await waitFor(() => expect(listings()).toBe(1));
  await idle();
  expect(listings()).toBe(1);
  current.connection = "online";
  view.rerender(<MediaApp />);
  await waitFor(() => expect(listings()).toBe(2));
});
