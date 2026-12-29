// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { Table2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAppSearchItems } from "@/shell/search/search-context";
import type { WorkbookSummary } from "../lib/contract";
import { forgetWorkbook, type OpenedWorkbook, openedWorkbooks } from "../lib/opened-shared";
import { workbookHref } from "../lib/routes";

/** The spreadsheets this account has opened from other people, below its own. */
export function OpenedFromOthers({
  account,
  own,
  when,
}: {
  account: string;
  /** The account's own, which search finds by name from here too, however large they are. */
  own: readonly Pick<WorkbookSummary, "container" | "title">[] | undefined;
  when: (date: Date) => string;
}) {
  const [books, setBooks] = useState<OpenedWorkbook[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => setBooks(openedWorkbooks(account)), [account]);
  // The header's search looks in this account's storage, where other people's are not.
  useAppSearchItems(
    account,
    "sheets",
    [...(own ?? []), ...books].map(({ container, title }) => ({
      id: container,
      title,
      type: "document",
      app: "sheets",
      href: workbookHref(container),
    })),
    true,
  );
  if (books.length === 0) return null;
  return (
    <section className="sht-opened" aria-labelledby="sht-opened-title">
      <h2 id="sht-opened-title" ref={heading} tabIndex={-1}>
        Opened from other people
      </h2>
      <p>Only on this device. Whether you can open one is still up to its owner.</p>
      <ul>
        {books.map(({ container, title, opened }) => (
          <li key={container}>
            <Link className="sht-name" href={workbookHref(container)}>
              <Table2 className="sht-icon" size={22} aria-hidden="true" />
              <span>
                {title}
                <small>
                  {new URL(container).host} · opened{" "}
                  {when(new Date(opened)).replace(/^Just/, "just")}
                </small>
              </span>
            </Link>
            <IconButton
              label={`Remove ${title} from this list`}
              variant="ghost"
              onClick={() => {
                // The button goes with its row, so the keyboard moves to the heading.
                heading.current?.focus();
                setBooks(forgetWorkbook(account, container));
              }}
            >
              <X aria-hidden="true" size={18} />
            </IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
