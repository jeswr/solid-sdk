// AUTHORED-BY Claude Opus 5.5
// 06-tasks §5.7: assignment sends an as:Announce through the SDK notify API.
import { describe, expect, it, vi } from "vitest";
import { announceAssignment, canAnnounce } from "../../src/apps/tasks/state/assignment-announce";

const session = {
  webId: "https://alice.example/profile#me",
  displayName: "Alice",
  storageUrl: "https://alice.example/",
  publicFetch: vi.fn() as unknown as typeof fetch,
  mode: "solid" as const,
};
const assignment = {
  assignee: "https://bob.example/profile#me",
  task: "https://alice.example/tasks/projects/home/1.ttl#it",
  tracker: "https://alice.example/tasks/projects/home.ttl#this",
  title: "Pay rent",
};

describe("assignment announce", () => {
  it("announces the task, tracker and summary as the assigner, without session credentials", async () => {
    const notify = vi.fn(async () => ({ delivered: true, inbox: "https://bob.example/inbox/" }));
    const factory = vi.fn(() => notify);
    expect(await announceAssignment(session, assignment, factory)).toBe(true);
    expect(factory).toHaveBeenCalledWith({
      webId: session.webId,
      fetch: session.publicFetch,
      ownStorageRoots: [session.storageUrl],
    });
    expect(notify).toHaveBeenCalledWith(assignment.assignee, {
      type: "Announce",
      actor: session.webId,
      object: assignment.task,
      target: assignment.tracker,
      summary: "Alice assigned you 'Pay rent'",
    });
  });
  it("falls back to generic names and reports undelivered or failed sends", async () => {
    const notify = vi.fn(async () => ({ delivered: false, inbox: null }));
    expect(
      await announceAssignment(
        { ...session, displayName: "" },
        { ...assignment, title: "" },
        () => notify,
      ),
    ).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      assignment.assignee,
      expect.objectContaining({ summary: "Someone assigned you 'Untitled'" }),
    );
    const failing = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await announceAssignment(session, assignment, () => failing)).toBe(false);
  });
  it("skips self, unassignment and demo pods", async () => {
    const factory = vi.fn();
    expect(
      await announceAssignment(session, { ...assignment, assignee: session.webId }, factory),
    ).toBe(false);
    expect(await announceAssignment(session, { ...assignment, assignee: undefined }, factory)).toBe(
      false,
    );
    expect(await announceAssignment({ ...session, mode: "demo" }, assignment, factory)).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    expect(
      await announceAssignment(
        {
          webId: session.webId,
          storageUrl: session.storageUrl,
          displayName: "Alice",
          mode: "solid",
        },
        assignment,
        factory,
      ),
    ).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    expect(canAnnounce(undefined)).toBe(false);
    expect(canAnnounce({ mode: "solid" })).toBe(false);
    expect(canAnnounce({ mode: "extension", publicFetch: fetch })).toBe(true);
  });
});
