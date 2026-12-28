// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Drive's rules for the signed-in storage, and what to say when one of them refuses. */
import { useMemo } from "react";
import type { DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { appName } from "../lib/documents/documents";
import {
  keeperOf,
  mayAddTo,
  mayDelete,
  mayMove,
  mayRename,
  mayShare,
  type Place,
} from "../lib/documents/rules";
import { useDrive } from "./drive-context";

export interface DriveRules {
  readonly canAddTo: (folder: string) => boolean;
  /** Rename, move and copy. */
  readonly canMove: (items: readonly DriveItem[]) => boolean;
  /** Rename and make a copy. */
  readonly canRename: (item: DriveItem) => boolean;
  readonly canDelete: (items: readonly DriveItem[]) => boolean;
  readonly canShare: (item: Pick<DriveItem, "url" | "workbook" | "target">) => boolean;
  readonly whyNotMove: (items: readonly DriveItem[]) => string;
  readonly whyNotDelete: (items: readonly DriveItem[]) => string;
  readonly whyNotShare: (item: Pick<DriveItem, "url" | "target">) => string;
}

export function driveRules(place: Place): DriveRules {
  const reason = (item: DriveItem | undefined): string => {
    const keeper = item && keeperOf(item.target ?? item.url, place.storageUrl);
    if (item && item.url === place.driveRoot) return "My Drive stays where it is";
    if (keeper === "suite") return "Your apps keep their settings here, so it can't be changed";
    if (keeper) return `Change it in ${appName(keeper)}, which looks after it`;
    return "This can't be changed here";
  };
  return {
    canAddTo: (folder) => mayAddTo(folder, place),
    canMove: (items) => items.every((item) => mayMove(item, place)),
    canRename: (item) => mayRename(item, place),
    canDelete: (items) => items.every((item) => mayDelete(item, place)),
    canShare: (item) => mayShare(item, place),
    whyNotMove: (items) => reason(items.find((item) => !mayMove(item, place))),
    whyNotDelete: (items) => reason(items.find((item) => !mayDelete(item, place))),
    whyNotShare: (item) => {
      if (item.target && !isOwnStorage(item.url, place.storageUrl))
        return "Ask the document owner to share it";
      const keeper = keeperOf(item.target ?? item.url, place.storageUrl);
      return keeper && keeper !== "suite"
        ? `Share it from ${appName(keeper)}`
        : "Your apps keep their settings here, so it can't be shared";
    },
  };
}

export function useDriveRules(): DriveRules {
  const {
    session: { storageUrl },
    driveRoot,
  } = useDrive();
  return useMemo(() => driveRules({ storageUrl, driveRoot }), [storageUrl, driveRoot]);
}
