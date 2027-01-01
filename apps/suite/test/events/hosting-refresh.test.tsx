// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { EVENT_STATUS, type HostView, hostingPaths, type Review } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import type { HostingWorkspace } from "../../src/apps/events/components/hosting-workspace";
import type { HostingAccount } from "../../src/apps/events/state/hosting";
import type { PodSession } from "../../src/lib/session/pod-session";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("../../src/apps/events/state/contacts", () => ({
  useContacts: () => ({ people: [], status: "ready" }),
}));
vi.mock("../../src/apps/events/state/replies", () => ({
  useReplies: () => ({ state: { status: "ready", replies: [] }, reload: vi.fn() }),
}));
vi.mock("../../src/apps/events/components/replies-panel", () => ({
  RepliesPanel: ({ actions }: { actions: React.ReactNode }) =>
    h("div", null, "Private replies", actions),
}));
vi.mock("../../src/apps/events/state/transport", () => ({ ownEventFetch: () => vi.fn() }));

import { HostDetail } from "../../src/apps/events/components/co-hosts";

const storageUrl = "https://host.example/",
  webId = `${storageUrl}profile/card#me`,
  other = "https://helper.example/card#me";
const url = hostingPaths(storageUrl, "a".repeat(32)).eventUrl;
const a = {
  webId: other,
  id: "b".repeat(32),
  requestId: "c".repeat(32),
  duties: ["edit"],
  stage: "active",
};
const card = {
  url,
  etag: '"one"',
  log: {
    guests: [],
    assignments: [a],
    history: [],
    revision: "r".repeat(32),
    event: {
      name: "Picnic",
      startDate: new Date("2099-02-01T15:00:00Z"),
      publication: "published",
      eventStatus: EVENT_STATUS.scheduled,
      organizer: webId,
      teamVersion: "t".repeat(32),
      coHosts: [other],
    },
  },
} as unknown as HostView;
const session = { mode: "solid", storageUrl, webId } as PodSession;
const repo = {
  refresh: vi.fn(),
  recover: vi.fn(),
  open: vi.fn(),
  preview: vi.fn(),
  decide: vi.fn(),
};
const update = vi.fn();
const show = (shown: HostView, offline = false) =>
  h(HostDetail, {
    card: shown,
    session,
    account: { repo } as unknown as HostingAccount,
    work: { update, offline } as unknown as HostingWorkspace,
    back: null,
    deleted: vi.fn(),
    copy: vi.fn(),
  });
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  repo.open.mockResolvedValue(card);
  repo.refresh.mockResolvedValue({ card, complete: true });
});
it("refreshes on the host’s next visit and reports any missing page without claiming those answers were shared", async () => {
  const changed = { ...card, etag: '"next"' };
  repo.refresh.mockResolvedValueOnce({ card: changed, complete: false });
  const view = await mount(show(card));
  expect(repo.refresh).toHaveBeenCalledTimes(1);
  expect(repo.refresh).toHaveBeenCalledWith(card);
  expect(update).toHaveBeenCalledWith(url, changed);
  expect(view.host.textContent).toContain("Shared answers cleared");
  await view.render(show(changed));
  expect(repo.refresh).toHaveBeenCalledTimes(1);
  await click(button("Refresh replies"));
  expect(repo.refresh).toHaveBeenCalledWith(changed);
  expect(view.host.textContent).toContain("Shared answers updated");
});
it("shows a stale-copy warning after interrupted refresh and only clears after the host resumes", async () => {
  const failed = structuredClone(card);
  failed.log.pending = {
    phase: "sync",
    decision: { operation: "refresh" },
  } as HostView["log"]["pending"] & {};
  repo.refresh.mockRejectedValueOnce(Error("interrupted"));
  repo.open.mockResolvedValue(failed);
  const view = await mount(show(card));
  expect(update).toHaveBeenCalledWith(url, failed);
  await view.render(show(failed));
  expect(view.host.textContent).toContain("Earlier answers may still be visible");
  repo.recover.mockResolvedValue(card);
  await click(button("Finish clearing answers"));
  expect(repo.recover).toHaveBeenCalledWith(failed);
  expect(view.host.textContent).toContain("Shared answers cleared");
});
it("never refreshes offline, retries on reconnection, and never derives authority from a proposed WebID", async () => {
  const view = await mount(show(card, true));
  expect(repo.refresh).not.toHaveBeenCalled();
  await view.render(show(card));
  expect(repo.refresh).toHaveBeenCalledTimes(1);
  const suggestedGuest = "https://guest.example/#me";
  const shown = {
    card,
    request: { ...a, actor: other, assignmentId: a.id, operation: "guest", suggestedGuest },
    before: {},
    after: { suggestedGuest },
  } as unknown as Review;
  repo.preview.mockResolvedValue(shown);
  await click(button("Check requests"));
  const review = view.host.querySelector('[aria-label="Review request"]') as HTMLElement;
  const input = review.querySelector("input") as HTMLInputElement;
  expect(input.value).toBe("");
  expect((review.querySelector("button") as HTMLButtonElement).disabled).toBe(true);
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      suggestedGuest,
    );
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await click(review.querySelector("button") as Element);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(suggestedGuest);
  expect(repo.decide).not.toHaveBeenCalled();
  await click(document.querySelector('[role="alertdialog"] button:last-of-type') as Element);
  expect(repo.decide).toHaveBeenCalledWith(shown, {
    approve: true,
    webId: suggestedGuest,
    grants: true,
  });
});

it("offers an explicit retry for interrupted event cleanup and signals completion on success", async () => {
  const { HostingListError } = await import("../../src/apps/events/components/hosting-workspace");
  const finishDeletion = vi
    .fn()
    .mockRejectedValueOnce(Error("interrupted"))
    .mockResolvedValue(undefined);
  const refresh = vi.fn();
  const notice = (offline: boolean) =>
    h(HostingListError, {
      work: {
        account: { repo: { finishDeletion } },
        failed: [],
        emptyFolders: [url],
        missing: false,
        update,
        refresh,
        offline,
      } as unknown as HostingWorkspace,
    });
  const view = await mount(notice(true));
  expect(button("Finish deletion").disabled).toBe(true);
  await view.render(notice(false));
  expect(finishDeletion).not.toHaveBeenCalled();
  await click(button("Finish deletion"));
  expect(finishDeletion).toHaveBeenCalledWith(url);
  expect(refresh).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Couldn’t remove");
  await click(button("Finish deletion"));
  expect(update).toHaveBeenCalledWith(url);
});
