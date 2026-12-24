// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { bookingHref, tripHref } from "@/apps/trips/lib/address";
import { boardHref } from "@/apps/whiteboard/lib/address";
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
 * would otherwise load with this file; the type fails to compile when an app is missing.
 */
const APPS: Record<AppSlug, true> = {
  home: true,
  drive: true,
  docs: true,
  tasks: true,
  permissions: true,
  sheets: true,
  notes: true,
  calendar: true,
  contacts: true,
  photos: true,
  chat: true,
  mail: true,
  music: true,
  money: true,
  health: true,
  bookmarks: true,
  insights: true,
  forms: true,
  recipes: true,
  media: true,
  journal: true,
  events: true,
  whiteboard: true,
  wallet: true,
  places: true,
  slides: true,
  publish: true,
  trips: true,
  ask: true,
  agent: true,
};
const appByFolder = new Map<string, AppSlug>([
  ...(Object.keys(APPS) as AppSlug[]).map((slug) => [slug, slug] as const),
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
    case "chat":
      return section === "rooms" && item
        ? page(`/chat/r/${encodeRef(new URL(".", url).href)}`)
        : page();
    case "events":
      return item === "index.ttl" ? page(query("/events", "event", encodeRef(url))) : page();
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
    case "whiteboard":
      return direct ? page(boardHref(url)) : page();
    default:
      return page();
  }
}
