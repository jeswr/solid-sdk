// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDay } from "@/lib/dates";
import type { OpenedItem } from "@/lib/other-pods/opened-items";
import "./opened-from-others.css";

/** The items from other people's pods that were opened on this device, each with a way to it. */
export function OpenedFromOthers({
  items,
  href,
  untitled,
  icon,
  onForget,
}: {
  items: readonly OpenedItem[];
  href: (url: string) => string;
  /** The name for an item that has none: "Untitled trip". */
  untitled: string;
  icon: ReactNode;
  onForget: (url: string) => void;
}) {
  return (
    <ul className="opened-from-others" aria-label="Opened from other people">
      {items.map(({ url, name, owner, opened }) => {
        const { host } = new URL(url);
        return (
          <li key={url}>
            {icon}
            <div>
              <Link href={href(url)}>{name || untitled}</Link>
              <p>
                {owner ? `${owner} (${host})` : host} · opened {formatDay(new Date(opened))}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ${name || untitled} from this list`}
              onClick={() => onForget(url)}
            >
              Remove
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
