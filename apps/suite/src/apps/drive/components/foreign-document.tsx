// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { sharedLinkGrant } from "@/components/open-shared-link";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import { workbookHref } from "../../sheets/lib/routes";
import { opensInSheets } from "../../sheets/lib/workbook/layout";
import { deckHref, isDeckAddress, mayOpenDeck } from "../../slides/lib/deck-link";
import type { DriveClient } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { readDeckTitle } from "../lib/preview/deck";
import { foreignPreviewFetch } from "../lib/preview/foreign";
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
  /** Whether an address has the layout the app gives its documents. */
  matches(url: string): boolean;
  /** How Drive records it: what it is kept as. */
  readonly item: { readonly kind: "folder" | "file"; readonly contentType?: string };
  /** The document's title. Rejects when it isn't such a document, or can't be read. */
  title(client: DriveClient, url: string): Promise<string>;
  /** Whether the app opens this address, as the app itself decides. */
  opens(session: PodSession, url: string): Promise<boolean>;
  href(url: string): string;
  /** The link that shows while the app is on its way. */
  readonly label: string;
  /** What Drive shows itself for an address that the app refuses; without it, the plain item. */
  show?(client: DriveClient, url: string): Promise<ReactNode>;
}

const WORKBOOK: ForeignKind = {
  matches: isWorkbookAddress,
  item: { kind: "folder" },
  title: readWorkbookTitle,
  opens: (session, url) =>
    opensInSheets(
      new URL("sheets/", session.storageUrl).href,
      url,
      // Nothing here is inside the reader's storage, so nothing carries their account.
      foreignPreviewFetch(session),
    ),
  href: workbookHref,
  label: "Open spreadsheet in Sheets",
  show: async (client, url) => <WorkbookTables {...(await readWorkbook(client, url))} />,
};
const DECK: ForeignKind = {
  matches: isDeckAddress,
  item: { kind: "file", contentType: "text/turtle" },
  title: readDeckTitle,
  opens: async (session, url) => mayOpenDeck(session, url),
  href: deckHref,
  label: "Open presentation in Slides",
};

function AppRedirect({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return <a href={href}>{label}</a>;
}
export function WorkbookRedirect({ url }: { url: string }) {
  return <AppRedirect href={workbookHref(url)} label={WORKBOOK.label} />;
}

/**
 * A spreadsheet or presentation in another person's pod. It opens in its own app, which reads it
 * without the account, shows it view-only and asks before the account is used. `fallback` shows
 * for anything else, and where the app refuses the address and Drive has nothing better to show.
 */
export function ForeignDocument({ url, fallback }: { url: string; fallback: ReactNode }) {
  const { session } = useDrive();
  const kind = isOwnStorage(url, session.storageUrl)
    ? undefined
    : [WORKBOOK, DECK].find((known) => known.matches(url));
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
      let name: string;
      try {
        name = await kind.title(client, url);
      } catch (error) {
        // A private one: its app asks before it uses the account, so Drive doesn't ask first.
        return sharedLinkGrant(session, url, error) && (await kind.opens(session, url))
          ? { in: "app" }
          : { in: "drive" };
      }
      const inApp = await kind.opens(session, url);
      if (!inApp && !kind.show) return { in: "drive" };
      const place: Place = inApp
        ? { in: "app" }
        : { in: "page", page: await kind.show?.(client, url) };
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
