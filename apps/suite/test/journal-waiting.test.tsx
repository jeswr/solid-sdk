// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { JournalPhotoLeftError } from "@jeswr/solid-journal";
import { expect, it, vi } from "vitest";
import { JOURNAL_REPLAY } from "../src/apps/journal/offline/entry";
import { ConnectionContext } from "../src/shell/sync/connection-state";
import { EditContext, type EditSession, type EditVersions } from "../src/shell/sync/edit-context";
import { click, mount } from "./drive-ui-dom";

// The dialog chooses its portal when the UI module is first imported.
const { toast } = await import("@jeswr/suite-ui");
const { WaitingEntries } = await import("../src/apps/journal/components/waiting-entries");

function screen(edits: EditSession | null, online = true) {
  return (
    <ConnectionContext.Provider
      value={{
        getSnapshot: () => (online ? "online" : "reconnecting"),
        subscribe: () => () => {},
      }}
    >
      <EditContext.Provider value={edits}>
        <WaitingEntries />
      </EditContext.Provider>
    </ConnectionContext.Provider>
  );
}

const waiting = { id: "first", guard: { tag: JOURNAL_REPLAY }, status: "waiting" };
const button = (text: string) => {
  const found = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === text,
  );
  if (!found) throw new Error(`No button named ${text}`);
  return found;
};
function queue(items: object[], conflicts: object[] = []) {
  const retry = vi.fn(async (_id: string) => {});
  const choose = vi.fn(async () => {});
  const review = vi.fn(
    async (): Promise<EditVersions> => ({
      mine: "My writing",
      theirs: "Other writing",
      etag: '"1"',
      canCopy: true,
    }),
  );
  const edits = {
    outbox: { pending: () => items, conflicts: () => conflicts, on: () => () => {} },
    adapter: { retry },
    review,
    choose,
  } as unknown as EditSession;
  return { retry, review, choose, edits };
}

it("distinguishes an unavailable queue from one that can accept entries, counting only Journal", async () => {
  const ui = await mount(screen(null, false));
  expect(ui.host.textContent).toContain("Keep your draft open");
  await ui.render(screen(null));
  expect(ui.host.textContent).toBe("");
  await ui.render(screen(queue([]).edits));
  expect(ui.host.textContent).toBe("");
  await ui.render(screen(queue([]).edits, false));
  expect(ui.host.textContent).toContain("New entries will sync");
  await ui.render(screen(queue([waiting, { guard: { tag: "tasks.intent.v1" } }]).edits));
  expect(ui.host.textContent).toContain("1 change is waiting");
  await ui.render(screen(queue([waiting, { ...waiting, id: "second" }]).edits));
  expect(ui.host.textContent).toContain("2 changes are waiting");
});

it("warns if a photo could not be verified or removed, without announcing its address", async () => {
  const url = "https://pod.example/journal/private-photo.png";
  const { edits, retry } = queue([
    { ...waiting, status: "failed", error: new JournalPhotoLeftError(url).message },
  ]);
  const ui = await mount(screen(edits, false));
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain("delete it in Drive");
  expect(ui.host.textContent).not.toContain(url);
  expect(button("Retry saving").disabled).toBe(true);
  await ui.render(screen(edits));
  const failed = vi.spyOn(toast, "error").mockReturnValue("error");
  try {
    retry.mockRejectedValueOnce(new Error("Unavailable"));
    await click(button("Retry saving"));
    expect(failed).toHaveBeenCalledWith(expect.stringContaining("still on this device"));
    await click(button("Retry saving"));
    expect(retry.mock.calls).toEqual([["first"], ["first"]]);
  } finally {
    failed.mockRestore();
  }
});

it("keeps the photo address through retry even if the next refusal has no address", async () => {
  const url = "https://pod.example/journal/our-photo.png";
  const other = "https://pod.example/journal/different.png";
  const ui = await mount(
    screen(
      queue([
        {
          ...waiting,
          status: "failed",
          error: `You don't have access. ${new JournalPhotoLeftError(url).message}`,
        },
        {
          ...waiting,
          id: "another",
          guard: { tag: "tasks.intent.v1" },
          error: new JournalPhotoLeftError(other).message,
        },
      ]).edits,
    ),
  );
  expect(ui.host.textContent).not.toContain(url);
  expect(ui.host.textContent).toContain("You don't have access.");
  const refused = queue([
    {
      ...waiting,
      status: "failed",
      error: "PUT https://pod.example/journal/entry.ttl failed: forbidden (403)",
    },
  ]);
  await ui.render(screen(refused.edits));
  expect(ui.host.textContent).toContain("You don't have access.");
  expect(ui.host.textContent).not.toContain("entry.ttl");
  await click(button("Show photo addresses"));
  expect(ui.host.textContent).toContain(url);
  expect(ui.host.textContent).not.toContain(other);
  expect(ui.host.querySelector('[role="alert"]')?.textContent).not.toContain(url);
  await ui.render(screen(queue([]).edits));
  expect(ui.host.textContent).toContain(url);
  await click(button("Dismiss photo warning"));
  expect(ui.host.textContent).not.toContain(url);
});

it("reads words only on request and requires a fresh review if saving the choice fails", async () => {
  const { edits, review, choose } = queue(
    [{ ...waiting, status: "conflict" }],
    [{ id: "compare", itemId: "first" }],
  );
  const ui = await mount(screen(edits, false));
  expect(button("Review versions").disabled).toBe(true);
  await ui.render(screen(edits));
  expect(review).not.toHaveBeenCalled();
  expect(ui.host.textContent).not.toContain("My writing");
  await click(button("Review versions"));
  expect(review).toHaveBeenCalledWith("compare");
  expect(document.body.textContent).toContain("My writing");
  expect(document.body.textContent).toContain("Other writing");
  choose.mockRejectedValueOnce(new Error("changed"));
  await click(button("Keep mine"));
  expect(document.body.textContent).toContain("Check the latest versions");
  expect(document.body.textContent).not.toContain("Keep mine");
  review.mockResolvedValueOnce({
    mine: "My writing",
    theirs: "Later words",
    etag: '"2"',
    canCopy: true,
  });
  await click(button("Check again"));
  expect(document.body.textContent).toContain("Later words");
  await click(button("Keep both"));
  expect(choose).toHaveBeenLastCalledWith(
    "compare",
    "both",
    expect.objectContaining({ etag: '"2"' }),
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("checks a missing entry again and asks before discarding its only remaining text", async () => {
  const { edits, review, choose } = queue(
    [{ ...waiting, status: "conflict" }],
    [{ id: "compare", itemId: "first" }],
  );
  const mine = { mine: "Unsent words", theirs: undefined, etag: undefined, canCopy: true };
  review.mockResolvedValueOnce(mine).mockResolvedValueOnce({ ...mine, missing: true });
  await mount(screen(edits));
  await click(button("Review versions"));
  expect(document.body.textContent).toContain("Couldn't read this version");
  expect(button("Keep mine").disabled).toBe(true);
  expect(button("Keep theirs").disabled).toBe(true);
  expect(document.body.textContent).not.toContain("Discard my change");
  await click(button("Check again"));
  expect(document.body.textContent).toContain("It may have moved or been deleted");
  expect(document.body.textContent).toContain("Unsent words");
  expect(button("Save a copy").disabled).toBe(false);
  await click(button("Discard my change"));
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("can't be undone");
  await click(button("Keep my change"));
  expect(choose).not.toHaveBeenCalled();
  await click(button("Discard my change"));
  await click(button("Discard change"));
  expect(choose).toHaveBeenCalledExactlyOnceWith("compare", "theirs", { ...mine, missing: true });
});

it("can save a missing entry as a copy without recreating the original", async () => {
  const { edits, review, choose } = queue(
    [{ ...waiting, status: "conflict" }],
    [{ id: "compare", itemId: "first" }],
  );
  const lost = {
    mine: "Unsent words",
    theirs: undefined,
    etag: undefined,
    canCopy: true,
    missing: true,
  };
  review.mockResolvedValueOnce(lost);
  await mount(screen(edits));
  await click(button("Review versions"));
  await click(button("Save a copy"));
  expect(choose).toHaveBeenCalledExactlyOnceWith("compare", "both", lost);
});

it.each([
  null,
  'W/"only"',
])("explicitly discards a local change when the pod returns %s", async (etag) => {
  const { edits, review, choose } = queue(
    [{ ...waiting, status: "conflict" }],
    [{ id: "compare", itemId: "first" }],
  );
  const resolve = vi
    .fn()
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue(undefined);
  edits.outbox.resolve = resolve;
  Object.assign(edits, { signal: new AbortController().signal });
  edits.adapter.reconnected = vi.fn(async () => {});
  review.mockResolvedValue({ mine: "Mine", theirs: "Read only", etag, canCopy: false });
  await mount(screen(edits));
  await click(button("Review versions"));
  expect(button("Keep mine").disabled).toBe(true);
  expect(button("Keep theirs").disabled).toBe(true);
  await click(button("Discard my change"));
  await click(button("Keep my change"));
  expect(resolve).not.toHaveBeenCalled();
  await click(button("Discard my change"));
  await click(button("Discard change"));
  expect(document.body.textContent).toContain("Couldn't discard");
  await click(button("Check again"));
  await click(button("Discard my change"));
  await click(button("Discard change"));
  expect(resolve.mock.calls).toEqual([
    ["compare", "theirs"],
    ["compare", "theirs"],
  ]);
  expect(choose).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
