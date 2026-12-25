// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";
import { healthHref } from "@/apps/health/lib/address";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { bookingHref, tripHref } from "@/apps/trips/lib/address";
import { boardHref } from "@/apps/whiteboard/lib/address";
import { chatPage, chatRoomOf } from "./chat-link";
import { encodeRef } from "./refs";

/** Where an item that an app keeps in its own folder of the pod opens. */
export interface AppItemPage {
  readonly app: AppSlug;
  /** The item itself, or the app's first page when the app has none for this item. */
  readonly href: string;
  /** Set when the item's own address is not the one asked about: a workbook is its folder. */
  readonly id?: string;
}

/**
 * Every app. Written out rather than taken from the UI library, which small helpers and the agent
 * would otherwise load with this file. A test compares it with the library's list.
 */
export const APPS: readonly AppSlug[] = [
  "home",
  "drive",
  "docs",
  "tasks",
  "permissions",
  "sheets",
  "notes",
  "calendar",
  "contacts",
  "photos",
  "chat",
  "mail",
  "music",
  "money",
  "health",
  "bookmarks",
  "insights",
  "forms",
  "recipes",
  "media",
  "journal",
  "events",
  "whiteboard",
  "wallet",
  "places",
  "slides",
  "publish",
  "trips",
  "ask",
  "agent",
];
const appByFolder = new Map<string, AppSlug>([
  ...APPS.map((slug) => [slug, slug] as const),
  ["whiteboards", "whiteboard"],
]);
const query = (path: string, name: string, value: string) =>
  `${path}?${new URLSearchParams({ [name]: value })}`;
const fileName = (url: string) => url.slice(url.lastIndexOf("/") + 1);

/**
 * The page for an item, by its place in the pod. Links, search and Home all use this, so an item
 * opens the same way from each. An app that can't find the item says so, or opens at its list.
 * Undefined for Drive's files, an app's own folder and anything outside the apps' folders.
 */
export function appItemPage(iri: string, storageUrl: string): AppItemPage | undefined {
  const url = iri.split("#")[0] as string;
  if (!url.startsWith(storageUrl)) return undefined;
  const [folder = "", section, item] = url.slice(storageUrl.length).split("/");
  const app = appByFolder.get(folder);
  if (!app || app === "drive" || !section) return undefined;
  const page = (href = `/${app}`) => ({ app, href });
  /** Directly in the app's folder, rather than in one of its sections. */
  const direct = item === undefined;
  switch (app) {
    case "chat": {
      // A file sent in a room opens the room.
      const room = chatRoomOf(url, storageUrl);
      return page(chatPage(iri, storageUrl) ?? (room && `/chat/r/${encodeRef(room)}`));
    }
    case "events":
      return item === "index.ttl" ? page(query("/events", "event", encodeRef(url))) : page();
    case "forms":
      return direct && url.endsWith(".ttl") ? page(query("/forms", "form", section)) : page();
    case "health":
      return page(healthHref(iri, `${storageUrl}health/`));
    case "journal":
      return url.endsWith("/") ? page() : page(query("/journal", "entry", fileName(url)));
    case "mail":
      return item === "threads" ? page(`/mail/t/${encodeRef(iri)}`) : page();
    case "media":
      return direct ? page(query("/media/item", "ref", url)) : page();
    case "money":
      // An account is known by its whole address, so a link to only its file opens Money.
      return section === "accounts" && iri.includes("#")
        ? page(`/money/a/${encodeRef(iri)}`)
        : page();
    case "photos":
      return section === "albums"
        ? page(`/photos/a/${encodeRef(url)}`)
        : page(`/photos/p/${encodeRef(iri)}`);
    case "places":
      return section === "places" && item
        ? page(query("/places", "place", item.replace(/\.ttl$/u, "")))
        : page();
    case "publish":
      return item === "site.ttl" ? page(query("/publish", "site", section)) : page();
    case "recipes":
      return direct ? page(`/recipes?recipe=${encodeRef(url)}`) : page();
    case "sheets": {
      const workbook = new URL(`${folder}/${section}/`, storageUrl).href;
      return { ...page(`/sheets/s/${encodeRef(workbook)}`), id: workbook };
    }
    case "slides":
      return page(deckHref(url));
    case "trips":
      if (direct) return page(tripHref(url));
      return section === "reservations" && item ? page(bookingHref(url)) : page();
    case "wallet":
      return direct ? page(query("/wallet", "card", section)) : page();
    case "whiteboard":
      return direct ? page(boardHref(url)) : page();
    default:
      return page();
  }
}
