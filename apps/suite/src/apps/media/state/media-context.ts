// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import type { MediaEntry, MediaList, MediaRecord } from "@jeswr/solid-media-log";
import { createContext, useContext } from "react";
import type { ListActions } from "../components/list-actions";
import type { MediaFiles } from "../lib/pod-files";
import type { ListSnapshot } from "./list-store";
import type { ReviewDrafts } from "./review-drafts";
import type { SharingSnapshot } from "./sharing-store";

export interface MediaContextValue {
  records: MediaRecord[];
  webId: string;
  offline: boolean;
  /** This pod's own files; absent until the pod's storage has been opened. */
  files: () => Promise<MediaFiles>;
  /** Where the pod is, to tell its own pictures from those on other sites. */
  storageUrl: string;
  /** Web pictures the person chose to load, for as long as the app is open. */
  allowed: ReadonlySet<string>;
  allowCover: (url: string) => void;
  /** Save changed fields. Rejects when they could not be saved. */
  change: (record: MediaRecord, patch: Partial<MediaEntry>) => Promise<void>;
  /** Like `change`, telling the person when it fails instead of rejecting. */
  update: (record: MediaRecord, patch: Partial<MediaEntry>) => void;
  /** Like `change`, and offer to undo it once it was saved. */
  changeWithUndo: (record: MediaRecord, patch: Partial<MediaEntry>, label: string) => Promise<void>;
  /** Save a change that is easy to make by mistake, and offer to undo it. */
  updateWithUndo: (record: MediaRecord, patch: Partial<MediaEntry>, label: string) => void;
  /** Reviews being written, which outlive the page they are written on. */
  drafts: ReviewDrafts;
  /** The same for private notes. */
  noteDrafts: ReviewDrafts;
  /** Whether another item, or a deleted one, may still need this cover. */
  coverNeeded: (cover: string, exceptId: string) => boolean;
  /** Ask for the date and rating, then finish it. */
  finish: (record: MediaRecord) => void;
  lists: ListSnapshot;
  listActions: ListActions;
  /** Ask which lists these should be on. */
  addToLists: (records: readonly MediaRecord[]) => void;
  /** Add something new to the shelf, and then to this list. */
  addForList: (list: MediaList, title: string) => void;
  /** The person's lists that others can open. */
  shared: SharingSnapshot;
  /** Check for sharing before deletion, including on the first visit to this page. */
  checkSharing: (list: MediaList) => Promise<boolean>;
  /** Read the folder and its recipients at the point of adding a title. */
  additionAudience: (
    list: MediaList,
  ) => Promise<{ audience: string; approval: string } | undefined>;
  /** Choose who can open a list. Resolves once that can be chosen, or has said why it can't. */
  share: (list: MediaList) => Promise<void>;
  /** Close a list to everyone else. Resolves to whether that is done; if not, says so. */
  stopSharing: (list: MediaList) => Promise<boolean>;
  /** Where the shelf was left, for the way back from an item. */
  shelfAddress: string;
}
export const MediaContext = createContext<MediaContextValue | null>(null);
export function useMediaApp(): MediaContextValue {
  const value = useContext(MediaContext);
  if (!value) throw new Error("This part of Media needs the open library");
  return value;
}
