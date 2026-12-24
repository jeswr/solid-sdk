// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { workbookHref } from "../../sheets/lib/routes";
import { readWorkbook, type WorkbookTable } from "../lib/preview/workbook";
import { useDrive } from "../state/drive-context";
import { useRecordSharedOpen } from "../state/shared";

/** A shared spreadsheet to look over; Sheets opens it to edit. `fallback` shows instead when the folder isn't a workbook. */
export function ForeignWorkbook({ url, fallback }: { url: string; fallback: ReactNode }) {
  const { client } = useDrive();
  const recordOpen = useRecordSharedOpen();
  const [state, setState] = useState<{
    url: string;
    client: typeof client;
    book?: { title: string; tables: WorkbookTable[] };
  }>();
  useEffect(() => {
    let live = true;
    readWorkbook(client, url).then(
      (book) => {
        if (!live) return;
        setState({ url, client, book });
        recordOpen({ url, name: book.title, kind: "folder" });
      },
      () => {
        if (live) setState({ url, client });
      },
    );
    return () => {
      live = false;
    };
  }, [client, url, recordOpen]);
  const current = state?.url === url && state.client === client ? state : undefined;
  if (!current)
    return (
      <div className="drv-boot" role="status">
        Loading…
      </div>
    );
  if (!current.book) return fallback;
  const { title, tables } = current.book;
  return (
    <section className="drv-preview-page" data-drive-preview aria-label="Spreadsheet preview">
      <header className="drv-preview-header">
        <AppHeading className="drv-preview-title">{title}</AppHeading>
        <span className="drv-preview-note">Preview</span>
        <Button asChild size="sm" variant="outline">
          <Link href={workbookHref(url)}>Open in Sheets</Link>
        </Button>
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
