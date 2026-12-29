// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { Check, CheckSquare, Ellipsis, Pencil, Trash2, Undo2 } from "lucide-react";
import { type CSSProperties, memo } from "react";
import { formatAge, formatDay } from "@/lib/dates";
import { type BookmarkItem, bookmarkTitle, localDay } from "../lib/library";
import { siteName, siteTile } from "../lib/links";
import { Highlight } from "./highlight";

export interface RowActions {
  edit: (item: BookmarkItem) => void;
  setRead: (ids: string[], read: boolean) => void;
  remove: (ids: string[]) => void;
  select: (id: string, selected: boolean) => void;
  toggleTag: (tag: string) => void;
  toggleSite: (site: string) => void;
}

/** Drawn again only when something in it changes, so a long list stays quick. */
export const BookmarkRow = memo(function BookmarkRow({
  item,
  terms,
  selected,
  activeTags,
  siteActive,
  editable,
  actions,
}: {
  item: BookmarkItem;
  terms: readonly string[];
  selected: boolean;
  activeTags: readonly string[];
  siteActive: boolean;
  editable: boolean;
  actions: RowActions;
}) {
  const { id, data } = item;
  const title = bookmarkTitle(data);
  const site = siteTile(data.url);
  const read = data.archived === true;
  const readLabel = read ? "Mark as unread" : "Mark as read";
  const ReadIcon = read ? Undo2 : Check;
  return (
    <li className="bkm-item" data-id={id} data-selected={selected || undefined}>
      <div className="bkm-lead">
        <div
          className="bkm-tile"
          aria-hidden="true"
          style={
            {
              "--bkm-tile": `var(--app-${site.colour})`,
              "--bkm-tile-soft": `var(--app-${site.colour}-soft)`,
            } as CSSProperties
          }
        >
          {site.letter}
        </div>
        <Checkbox
          className="bkm-check"
          aria-label={`Select ${title}`}
          checked={selected}
          onCheckedChange={(checked) => actions.select(id, checked === true)}
        />
      </div>
      <div className="bkm-content">
        <h2 data-read={read || undefined}>
          <a dir="auto" href={data.url} target="_blank" rel="noopener noreferrer">
            <Highlight text={title} terms={terms} />
          </a>
        </h2>
        <div className="bkm-meta">
          <span className="bkm-from">
            <button
              type="button"
              className="bkm-site"
              title={`Show only ${siteName(data.url)}`}
              aria-pressed={siteActive}
              onClick={() => actions.toggleSite(siteName(data.url))}
            >
              <span>
                <Highlight text={siteName(data.url)} terms={terms} />
              </span>
            </button>
            {data.created && (
              <time dateTime={data.created.toISOString()} title={formatDay(localDay(data.created))}>
                {formatAge(data.created)}
              </time>
            )}
          </span>
          {read && (
            <span className="bkm-read">
              <Check size={12} aria-hidden="true" />
              Read
            </span>
          )}
          {data.tags?.map((name) => (
            <button
              key={name}
              type="button"
              className="bkm-tag"
              aria-pressed={activeTags.includes(name)}
              onClick={() => actions.toggleTag(name)}
            >
              #<Highlight text={name} terms={terms} />
            </button>
          ))}
        </div>
        {data.description && (
          <p className="bkm-description" dir="auto">
            <Highlight text={data.description} terms={terms} />
          </p>
        )}
        {data.notes && (
          <p className="bkm-notes" dir="auto">
            <Highlight text={data.notes} terms={terms} />
          </p>
        )}
      </div>
      <div className="bkm-actions">
        <IconButton
          label={`${readLabel}: ${title}`}
          variant="ghost"
          className="bkm-quick-action"
          disabled={!editable}
          onClick={() => actions.setRead([id], !read)}
        >
          <ReadIcon size={16} aria-hidden="true" />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={`Actions for ${title}`}
              variant="ghost"
              data-slot="dropdown-menu-trigger"
            >
              <Ellipsis size={18} aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="bkm-menu">
            <DropdownMenuItem disabled={!editable} onSelect={() => actions.setRead([id], !read)}>
              <ReadIcon aria-hidden="true" />
              {readLabel}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!editable} onSelect={() => actions.edit(item)}>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.select(id, true)}>
              <CheckSquare aria-hidden="true" />
              Select
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!editable}
              variant="destructive"
              onSelect={() => actions.remove([id])}
            >
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
});
