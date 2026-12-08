// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { useNoteDraft } from "../src/apps/notes/state/use-note-draft";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(async () => {}),
  deliver: vi.fn(async (_resource: string, _refs: readonly { iri: string }[]) => {}),
}));
vi.mock("@jeswr/suite-sdk/chips", async (original) => {
  const real = await original<typeof import("@jeswr/suite-sdk/chips")>();
  return {
    ...real,
    notifySavedHtml: mocks.notify,
    // The real "who is new" rule, with only the delivery replaced.
    notifySavedChips: async (
      _session: unknown,
      resource: string,
      before: Parameters<typeof real.addedChipRefs>[0],
      after: Parameters<typeof real.addedChipRefs>[1],
    ) => {
      const added = real.addedChipRefs(before, after);
      if (added.length) await mocks.deliver(resource, added);
    },
  };
});
vi.mock("@/lib/session/pod-session", () => {
  // One stable session, as the real provider gives: a new one per render would rebind the writer.
  const state = { status: "ready", session: { webId: "https://pod.example/me#me" } };
  return { usePodSessionState: () => state };
});

const podRoot = "https://pod.example/";
const person = (iri: string) =>
  `<p><a data-chip data-chip-kind="person" data-chip-label="x" href="${iri}">@x</a></p>`;
const chip = person("https://evil.example/profile#me");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  mocks.notify.mockClear();
  mocks.deliver.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const webId = `${podRoot}profile#notify-${Math.random()}`;
  const demo = createDemoPod({ root: podRoot });
  const pod = { offline: false };
  const store = createNotesStore({
    fetch: async (...args) => {
      if (pod.offline) throw new TypeError("Failed to fetch");
      return demo.fetch(...args);
    },
    podRoot,
    webId,
  });
  const note = await store.create({ title: "Note", body: "<p>Hello</p>" });
  const pending = getPendingDrafts(webId);
  const hook = renderHook(() => useNoteDraft(note, store, async () => {}, pending));
  return { hook, pod, pending, note, store };
}

it("still notifies for a chip the user typed", async () => {
  const { hook } = await setup();
  act(() => hook.result.current.change({ body: chip }));
  await act(async () => {
    await hook.result.current.flush();
  });
  expect(mocks.notify).toHaveBeenCalledOnce();
});

it("never re-sends mention notifications for chips that a restore brings back (F2)", async () => {
  const { hook } = await setup();
  act(() => hook.result.current.change({ body: chip, preserveCurrent: true }));
  await act(async () => {
    await hook.result.current.flush();
  });
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("notifies a mention typed after a restore, in the same unsaved draft, and only that one", async () => {
  const { hook, pod } = await setup();
  // The restore cannot be saved yet, so its draft stays pending.
  pod.offline = true;
  act(() => hook.result.current.change({ body: chip, preserveCurrent: true }));
  await act(async () => {
    await hook.result.current.flush().catch(() => {});
  });
  const typed = person("https://friend.example/profile#me");
  act(() => hook.result.current.change({ body: chip + typed }));
  pod.offline = false;
  await act(async () => {
    await hook.result.current.flush();
  });
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.deliver).toHaveBeenCalledOnce();
  expect(mocks.deliver.mock.calls[0]?.[1].map((ref) => ref.iri)).toEqual([
    "https://friend.example/profile#me",
  ]);
  // The restore is saved: the next edit is an ordinary one again.
  act(() => hook.result.current.change({ body: `${chip}${typed}<p>More</p>` }));
  await act(async () => {
    await hook.result.current.flush();
  });
  expect(mocks.notify).toHaveBeenCalledOnce();
  expect(mocks.deliver).toHaveBeenCalledOnce();
});

it("delivers nothing for a restore draft that has no record of the restored mentions", async () => {
  const { hook, pending, note, store } = await setup();
  const save = vi.fn(async () => note);
  // A draft kept by an earlier build: restore intent, but no record.
  act(() =>
    pending.change(
      note,
      { title: note.title, body: chip, labels: [], preserveCurrent: true },
      save,
    ),
  );
  await act(async () => {
    await hook.result.current.flush();
  });
  // The hook saved the draft through its own writer (not the one the draft was queued with).
  expect(save).not.toHaveBeenCalled();
  expect((await store.read(note.url))?.body).toContain("https://evil.example/profile#me");
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.deliver).not.toHaveBeenCalled();
});
