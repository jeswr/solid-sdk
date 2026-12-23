// AUTHORED-BY Claude Opus 5.6
import type { DataCategory } from "../model/domains";

export interface AppLink {
  readonly href: string;
  readonly label: string;
}

const MEDIA: AppLink = { href: "/media", label: "Media" };

/**
 * The suite app that shows what a service's import writes. Only apps that read these imports are
 * listed: a link here is a promise that the data is on the page it opens.
 */
const APPS: Readonly<Record<string, AppLink>> = {
  spotify: { href: "/music", label: "Music" },
  "bank-statements": { href: "/money", label: "Money" },
  pocket: { href: "/bookmarks", label: "Bookmarks" },
  "google-photos": { href: "/photos", label: "Photos" },
  netflix: MEDIA,
  letterboxd: MEDIA,
  steam: MEDIA,
  goodreads: MEDIA,
  storygraph: MEDIA,
};
export const appLinkFor = (id: string): AppLink | undefined => APPS[id];

/** The Home page listing a kind of data; everything imported is listed on one. */
export const homeLink = (domain: Pick<DataCategory, "id" | "label">): AppLink => ({
  href: domain.id === "personal" ? "/home" : `/home/${domain.id}`,
  label: domain.label,
});

/** Where to go after an import: the app first, then the Home pages that list the rest. */
export function resultLinks(
  id: string,
  domains: readonly Pick<DataCategory, "id" | "label">[],
): AppLink[] {
  const app = appLinkFor(id);
  const pages = domains.map(homeLink);
  // Media is also a kind of data: one link by that name is enough.
  return app ? [app, ...pages.filter(({ label }) => label !== app.label)] : pages;
}
