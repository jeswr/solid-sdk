// AUTHORED-BY Claude Opus 5.6
"use client";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { sharedLinkGrant } from "@/components/open-shared-link";
import { AppHeading } from "@/shell/app-frame";
import { workbookHref } from "../../sheets/lib/routes";
import { opensInSheets } from "../../sheets/lib/workbook/layout";
import { foreignPreviewFetch } from "../lib/preview/foreign";
import { readWorkbook, readWorkbookTitle, type WorkbookTable } from "../lib/preview/workbook";
import { useDrive } from "../state/drive-context";
import { useRecordSharedOpen } from "../state/shared";

export function WorkbookRedirect({ url }: { url: string }) {
  const router = useRouter();
  useEffect(() => router.replace(workbookHref(url)), [router, url]);
  return <a href={workbookHref(url)}>Open spreadsheet in Sheets</a>;
}

/** Where a shared spreadsheet shows: in Sheets, as a table here, or as the folder it is kept in. */
type Place = "sheets" | "folder" | { title: string; tables: WorkbookTable[] };

/**
 * A spreadsheet in another person's pod. It opens in Sheets, which reads it without the account,
 * shows it view-only and asks before the account is used. Where Sheets refuses the address, Drive
 * shows the cells. `fallback` shows instead when the folder isn't a workbook.
 */
export function ForeignWorkbook({ url, fallback }: { url: string; fallback: ReactNode }) {
  const { client, session } = useDrive();
  const recordOpen = useRecordSharedOpen();
  const [state, setState] = useState<{ url: string; client: typeof client; place: Place }>();
  useEffect(() => {
    let live = true;
    const inSheets = () =>
      opensInSheets(
        new URL("sheets/", session.storageUrl).href,
        url,
        // Nothing here is inside the reader's storage, so nothing carries their account.
        foreignPreviewFetch(session),
      );
    const find = async (): Promise<Place> => {
      let name: string;
      try {
        name = await readWorkbookTitle(client, url);
      } catch (error) {
        // A private one: Sheets asks before it uses the account, so Drive doesn't ask first.
        return sharedLinkGrant(session, url, error) && (await inSheets()) ? "sheets" : "folder";
      }
      const place = (await inSheets()) ? "sheets" : await readWorkbook(client, url);
      if (live) recordOpen({ url, name, kind: "folder" });
      return place;
    };
    find().then(
      (place) => live && setState({ url, client, place }),
      () => live && setState({ url, client, place: "folder" }),
    );
    return () => {
      live = false;
    };
  }, [client, session, url, recordOpen]);
  const place = state?.url === url && state.client === client ? state.place : undefined;
  if (!place)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  if (place === "sheets") return <WorkbookRedirect url={url} />;
  if (place === "folder") return fallback;
  const { title, tables } = place;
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
