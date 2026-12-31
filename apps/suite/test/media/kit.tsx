// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** What Media's parts need around them in a test. */
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { MediaContext, type MediaContextValue } from "../../src/apps/media/state/media-context";

import { ReviewDrafts } from "../../src/apps/media/state/review-drafts";

/** The parts of a repository that a test about entries doesn't use. */
export const noLists = {
  createList: vi.fn(),
  editList: vi.fn(),
  removeList: vi.fn(),
  restoreList: vi.fn(),
};
export const record = (data: Partial<MediaEntry> = {}, id = "1"): MediaRecord => ({
  id: `https://pod.example/media/${id}`,
  url: `https://pod.example/media/${id}`,
  etag: '"1"',
  data: { title: "The Copper Shore", year: 2025, kind: "film", status: "want", ...data },
});
/** What saving a new entry resolves to. */
export const savedRecord = async (data: MediaEntry) => record(data, "new");
export function mediaContext(value: Partial<MediaContextValue> = {}): MediaContextValue {
  const drafts = new ReviewDrafts();
  const noteDrafts = new ReviewDrafts("privateNote");
  const context: MediaContextValue = {
    records: [],
    webId: "https://pod.example/profile#me",
    offline: false,
    files: vi.fn(async () => {
      throw new Error("No files in this test");
    }),
    storageUrl: "https://pod.example/",
    allowed: new Set(),
    allowCover: vi.fn(),
    change: vi.fn(async (item, patch) => {
      context.records = context.records.map((other) =>
        other.id === item.id ? { ...other, data: { ...other.data, ...patch } } : other,
      );
    }),
    update: vi.fn(),
    changeWithUndo: vi.fn((item, patch) => context.change(item, patch)),
    updateWithUndo: vi.fn(),
    lists: { lists: [], unavailable: false, unsupported: false, loaded: true, saving: 0 },
    listActions: {
      create: vi.fn(),
      edit: vi.fn(async () => {}),
      change: vi.fn(),
      add: vi.fn(async () => 1),
      takeOff: vi.fn(),
      remove: vi.fn(async () => true),
      moveNext: vi.fn(() => true),
      leaveNext: vi.fn(),
    },
    addToLists: vi.fn(),
    addForList: vi.fn(),
    drafts,
    noteDrafts,
    coverNeeded: () => false,
    finish: vi.fn(),
    shared: {},
    checkSharing: vi.fn(async () => false),
    additionAudience: vi.fn(async () => undefined),
    share: vi.fn(async () => {}),
    stopSharing: vi.fn(async () => true),
    shelfAddress: "/media",
    ...value,
  };
  for (const kept of [drafts, noteDrafts])
    kept.open({
      records: () => context.records,
      loaded: () => true,
      offline: () => context.offline,
      change: (item, patch) => context.change(item, patch),
      onUnsaved: vi.fn(),
    });
  return context;
}
export const within = (value: MediaContextValue, children: ReactNode) => (
  <MediaContext value={value}>{children}</MediaContext>
);
