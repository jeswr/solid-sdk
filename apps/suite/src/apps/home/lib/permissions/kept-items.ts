// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Where the apps keep what one share opens: a form with the folder for its answers, a website, an
// album with its photos, and a photo with its original and its small copy.
import { isShortcut } from "@/apps/drive/lib/files/paths";
import { classificationForType } from "../model/classify";
import type { Classification } from "../model/domains";
import type { WalkedAccess } from "./types";

/**
 * A Drive folder may contain anything. Its first child's type says nothing
 * about the folder itself. A Drive shortcut is stored as a bookmark, but it
 * is a file in Drive, not an entry in the person's Bookmarks collection.
 */
export function classifyDriveEntry(
  { url, isContainer }: WalkedAccess,
  storage: string,
  classes: Map<string, Classification>,
) {
  if (!url.startsWith(`${storage}drive/`)) return;
  const type = classes.get(url)?.dataType;
  if (isContainer ? !type : type?.id === "bookmarks" && isShortcut(url))
    classes.set(url, classificationForType("files"));
}

export interface KeptItem {
  kind: "form" | "site" | "album" | "photo";
  url: string;
}

const PHOTO_FILE = /^photos\/(?:items|originals|thumbs)\/([^/]+)\.[^/.]+$/;

/** What this address is part of. `known`: whether the check came past an address. */
export function keptItem(
  url: string,
  storage: string,
  known: (url: string) => boolean,
): KeptItem | undefined {
  if (!url.startsWith(storage)) return undefined;
  const path = url.slice(storage.length);
  const answers = /^(forms\/[^/]+)-answers\/$/.exec(path)?.[1];
  if (answers || /^forms\/[^/]+\.ttl$/.test(path)) {
    const form = answers ? `${storage}${answers}.ttl` : url;
    return known(form) ? { kind: "form", url: form } : undefined;
  }
  const site = /^public\/sites\/[^/]+\//.exec(path)?.[0];
  if (site) return { kind: "site", url: storage + site };
  if (/^photos\/albums\/[^/]+\.ttl$/.test(path)) return { kind: "album", url };
  const id = PHOTO_FILE.exec(path)?.[1];
  const photo = `${storage}photos/items/${id}.ttl`;
  return id && known(photo) ? { kind: "photo", url: photo } : undefined;
}

/** The document that holds the name of an item kept elsewhere, such as a website's own page. */
export function namedBy(url: string, storage: string): string | undefined {
  const site = url.startsWith(`${storage}public/sites/`)
    ? /^([^/]+)\/$/.exec(url.slice(`${storage}public/sites/`.length))?.[1]
    : undefined;
  if (site) return `${storage}publish/${site}/site.ttl`;
  return url.startsWith(`${storage}forms/`) && url.endsWith("-answers/")
    ? url.replace(/-answers\/$/, ".ttl")
    : undefined;
}
