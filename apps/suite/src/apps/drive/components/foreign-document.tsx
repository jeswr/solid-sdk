// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { sharedLinkGrant } from "@/components/open-shared-link";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import { workbookHref } from "../../sheets/lib/routes";
import { opensInSheets } from "../../sheets/lib/workbook/layout";
import { deckHref, isDeckAddress } from "../../slides/lib/deck-link";
import type { DriveClient } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { readDeckTitle } from "../lib/preview/deck";
import { foreignPreviewFetch } from "../lib/preview/foreign";
import { isTitledAddress, readTitle, type TitledKind } from "../lib/preview/titled";
import {
  isWorkbookAddress,
  readWorkbook,
  readWorkbookTitle,
  type WorkbookTable,
} from "../lib/preview/workbook";
import { useDrive } from "../state/drive-context";
import { useRecordSharedOpen } from "../state/shared";

/** A kind of document that an app of its own opens from another person's pod. */
interface ForeignKind {
  /** Whether an address has the layout the app gives its documents, somewhere it may read. */
  matches(url: string, session: PodSession): boolean;
  /** How Drive records it: what it is kept as. */
  readonly item: { readonly kind: "folder" | "file"; readonly contentType?: string };
  /** The document's title. Rejects when it isn't such a document, or can't be read. */
  title(client: DriveClient, url: string): Promise<string>;
  href(url: string): string;
  /** The link that shows while the app is on its way. */
  readonly label: string;
  /** Only for an app that has to ask the pod whether it opens an address there. */
  readonly refusal?: {
    applies(session: PodSession, url: string): Promise<boolean>;
    /** What Drive shows of the document instead. */
    show(client: DriveClient, url: string): Promise<ReactNode>;
  };
}

const WORKBOOK: ForeignKind = {
  matches: isWorkbookAddress,
  item: { kind: "folder" },
  title: readWorkbookTitle,
  href: workbookHref,
  label: "Open spreadsheet in Sheets",
  refusal: {
    applies: async (session, url) =>
      !(await opensInSheets(
        new URL("sheets/", session.storageUrl).href,
        url,
        // Nothing here is inside the reader's storage, so nothing carries their account.
        foreignPreviewFetch(session),
      )),
    show: async (client, url) => <WorkbookTables {...(await readWorkbook(client, url))} />,
  },
};
const DECK: ForeignKind = {
  matches: (url, session) => isDeckAddress(url) && mayOpenAddress(session, url),
  item: { kind: "file", contentType: "text/turtle" },
  title: readDeckTitle,
  href: deckHref,
  label: "Open presentation in Slides",
};
const titled = (kind: TitledKind, href: (url: string) => string, label: string): ForeignKind => ({
  matches: (url, session) => isTitledAddress(url, kind) && mayOpenAddress(session, url),
  item: { kind: "file", contentType: "text/turtle" },
  title: (client, url) => readTitle(client, url, kind),
  href,
  label,
});
const KINDS: readonly ForeignKind[] = [
  WORKBOOK,
  DECK,
  titled("document", (url) => `/docs/d/${encodeRef(url)}`, "Open document in Docs"),
  titled("note", (url) => `/notes/n/${encodeRef(url)}`, "Open note in Notes"),
  titled("album", (url) => `/photos/a/${encodeRef(url)}`, "Open album in Photos"),
  titled("photo", (url) => `/photos/p/${encodeRef(`${url}#it`)}`, "Open photo in Photos"),
];

function AppRedirect({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return <a href={href}>{label}</a>;
}
export function WorkbookRedirect({ url }: { url: string }) {
  return <AppRedirect href={workbookHref(url)} label={WORKBOOK.label} />;
}

/**
 * Something an app of the suite made, in another person's pod. It opens in its own app, which reads it
 * without the account, shows it view-only and asks before the account is used. `fallback` shows
 * for anything else, and for a file that the app sent back because it isn't one of its documents.
 */
export function ForeignDocument({ url, fallback }: { url: string; fallback: ReactNode }) {
  const { session } = useDrive();
  const asFile = useSearchParams().get("as") === "file";
  const kind =
    asFile || isOwnStorage(url, session.storageUrl)
      ? undefined
      : KINDS.find((known) => known.matches(url, session));
  return kind ? <InItsApp kind={kind} url={url} fallback={fallback} /> : fallback;
}

/** Where the document shows: in its app, as the plain item it is kept as, or as Drive shows it. */
type Place = { in: "app" } | { in: "drive" } | { in: "page"; page: ReactNode };

function InItsApp({
  kind,
  url,
  fallback,
}: {
  kind: ForeignKind;
  url: string;
  fallback: ReactNode;
}) {
  const { client, session } = useDrive();
  const recordOpen = useRecordSharedOpen();
  const [state, setState] = useState<{ url: string; client: typeof client; place: Place }>();
  useEffect(() => {
    let live = true;
    const find = async (): Promise<Place> => {
      const refused = async () => (await kind.refusal?.applies(session, url)) ?? false;
      let name: string;
      try {
        name = await kind.title(client, url);
      } catch (error) {
        // A private one: its app asks before it uses the account, so Drive doesn't ask first.
        return sharedLinkGrant(session, url, error) && !(await refused())
          ? { in: "app" }
          : { in: "drive" };
      }
      const place: Place = (await refused())
        ? { in: "page", page: await kind.refusal?.show(client, url) }
        : { in: "app" };
      if (live) recordOpen({ url, name, ...kind.item });
      return place;
    };
    find().then(
      (place) => live && setState({ url, client, place }),
      () => live && setState({ url, client, place: { in: "drive" } }),
    );
    return () => {
      live = false;
    };
  }, [kind, client, session, url, recordOpen]);
  const place = state?.url === url && state.client === client ? state.place : undefined;
  if (!place)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  if (place.in === "app") return <AppRedirect href={kind.href(url)} label={kind.label} />;
  return place.in === "page" ? place.page : fallback;
}

function WorkbookTables({ title, tables }: { title: string; tables: WorkbookTable[] }) {
  return (
    <section className="drv-preview-page" data-drive-preview aria-label="Spreadsheet preview">
      <header className="drv-preview-header">
        <AppHeading className="drv-preview-title">{title}</AppHeading>
        <span className="drv-preview-note">Preview</span>
      </header>
      <div className="drv-preview-body">
        <div className="drv-preview-scroll">
          {tables.map((table, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: sheets are positional
            <table key={index} className="drv-csv">
              <caption>{table.name}</caption>
              <tbody>
                {table.rows.map((row, r) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
                  <tr key={r}>
                    {row.map((cell, c) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional
                      <td key={c}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          {tables.some((table) => table.truncated) ? (
            <p className="drv-preview-note">Showing the first 200 rows and 26 columns.</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
