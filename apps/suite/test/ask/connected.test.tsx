// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { act, click, deferred, mount } from "../drive-ui-dom";

const mocks = vi.hoisted(() => ({ open: vi.fn() }));
const session = {
  mode: "demo",
  webId: "https://pod.example/me",
  storageUrl: "https://pod.example/",
};
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  PodSessionGate: ({ children }: { children: (value: typeof session) => ReactNode }) =>
    children(session),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("../../src/apps/ask/demo/sample", () => ({ ensureAskSample: async () => {} }));
vi.mock("../../src/apps/ask/lib/retrieval", async (original) => ({
  ...(await original<typeof import("../../src/apps/ask/lib/retrieval")>()),
  openAskRetrieval: mocks.open,
}));

import { AskApp } from "../../src/apps/ask/components/ask-app";

it("keeps a question through a failed reading of the pod, and answers it after Retry", async () => {
  const first = deferred<never>();
  mocks.open.mockReturnValueOnce(first.promise);
  const { host } = await mount(<AskApp />);
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find((item) => item.textContent?.includes(name));
  const suggestion = "When does my passport expire?";
  await click(button(suggestion) as Element);
  await click(button("Ask my pod") as Element);
  expect(host.textContent).toContain("Reading your pod to answer");
  // The page used to be replaced by the error, and the question went with it.
  await act(async () => first.reject(new Error("offline")));
  expect(host.textContent).toContain("We couldn't read your pod");
  expect(host.textContent).not.toContain("Reading your pod to answer");
  expect(host.querySelector("textarea")?.value).toBe(suggestion);
  mocks.open.mockResolvedValueOnce({
    count: 1,
    scopes: ["notes"],
    limited: false,
    inboxUnidentified: false,
    dispose: () => {},
    retrieve: () => [
      {
        url: "https://pod.example/passport#it",
        title: "Passport",
        text: "My passport expires in 2028.",
        app: "notes",
        type: "document",
        modified: "2026-11-10T10:00:00Z",
        href: "/notes/n/passport",
      },
    ],
  });
  await click(button("Try again") ?? (button("Retry") as Element));
  expect(host.textContent).not.toContain("We couldn't read your pod");
  expect(host.textContent).toContain("My passport expires in 2028.");
});
