// AUTHORED-BY Claude Opus 5.6
"use client";
import { useAppSearchItems } from "@/shell/search/search-context";
import { pageIdOf, placeHref, siteKeyOf } from "../lib/address";
import { UNTITLED } from "../lib/editor";
import { usePublish } from "./publish-context";

/** Lets the header search find sites, posts and pages by title. */
export function usePublishSearchItems() {
  const { session, snapshot } = usePublish();
  const about = { type: "document", app: "publish", owner: session.webId } as const;
  useAppSearchItems(
    session.webId,
    "publish",
    snapshot.status === "ready"
      ? snapshot.sites.flatMap(({ url, data: { name, description } }) => {
          const site = siteKeyOf(url);
          return [
            { ...about, id: url, title: name, body: description, href: placeHref({ site }) },
            ...(snapshot.pages[url] ?? []).map((page) => {
              // The words being written, which may not be public yet.
              const { title, kind } = page.changes?.data ?? page.data;
              return {
                ...about,
                id: page.url,
                title: title || UNTITLED[kind],
                parent: name,
                href: placeHref({ site, page: pageIdOf(page.url) }),
              };
            }),
          ];
        })
      : undefined,
  );
}
