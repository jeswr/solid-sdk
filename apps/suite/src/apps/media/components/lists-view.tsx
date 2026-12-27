// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import type { MediaList, MediaRecord } from "@jeswr/solid-media-log";
import {
  Button,
  DropdownMenuItem,
  EmptyState,
  ErrorState,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import {
  Check,
  ChevronLeft,
  Copy,
  LayoutGrid,
  LayoutList,
  List,
  ListOrdered,
  Pencil,
  Plus,
  Share2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { itemHref } from "../lib/links";
import {
  collections,
  LISTS_HREF,
  type ListView as ListContents,
  type ListedItem,
  listCount,
  listHref,
  listText,
  moveListed,
  upNext,
  upNextList,
  viewList,
} from "../lib/lists";
import { progressLabel } from "../lib/progress";
import { isOpen, KIND_LABELS, shelfHref, statusLabel } from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { Arrange } from "./arrange";
import { MediaCover } from "./cover";
import { AddByTyping } from "./list-add";
import { ListNoteDialog } from "./list-dialogs";
import { Confirm, isOpenToOthers, SharingPanel } from "./list-sharing";
import { ProgressText } from "./progress";
import { Stars } from "./stars";

/** Something that left the shelf still has its name to draw a cover from. */
const coverOf = ({ record, title }: Pick<ListedItem, "record" | "title">) =>
  record?.data ?? { title, kind: "film" as const, status: "want" as const };

/** The first few covers, one behind the other. */
function Covers({ items }: { items: readonly Pick<ListedItem, "id" | "record" | "title">[] }) {
  return (
    <span className="media-stack" aria-hidden="true">
      {items.slice(0, 5).map((item) => (
        <span key={item.id}>
          <MediaCover data={coverOf(item)} />
        </span>
      ))}
    </span>
  );
}
function ListCard({
  href,
  title,
  facts,
  description,
  items,
}: {
  href: string;
  title: ReactNode;
  facts: string;
  description?: string | undefined;
  items: readonly Pick<ListedItem, "id" | "record" | "title">[];
}) {
  return (
    <Link href={href} className="media-list-card">
      <Covers items={items} />
      <span className="media-row-main">
        <span className="media-row-title">{title}</span>
        <span className="media-small">{facts}</span>
        {description && <span className="media-small media-list-about">{description}</span>}
      </span>
    </Link>
  );
}
/** Said instead of an empty page when the lists could not be read. */
function ListsError({ some = false, onRetry }: { some?: boolean; onRetry: () => void }) {
  return (
    <ErrorState error="unreachable" actions={{ retry: onRetry }}>
      <p>
        {some
          ? "Some of your lists couldn't be read. They are still in your pod."
          : "Couldn't load your lists. They are still in your pod."}
      </p>
    </ErrorState>
  );
}
export function ListsView({
  onNew,
  onRetry,
  children,
}: {
  onNew: () => void;
  onRetry: () => void;
  /** Lists of other people. */
  children?: ReactNode;
}) {
  const { records, lists, offline, shared } = useMediaApp();
  const shown = useMemo(
    () => collections(lists.lists).map((list) => ({ list, view: viewList(list.data, records) })),
    [lists.lists, records],
  );
  const next = useMemo(
    () => upNext(records, upNextList(lists.lists)?.data),
    [records, lists.lists],
  );
  if (lists.unsupported)
    return (
      <div className="media-lists">
        <AppHeading>Lists</AppHeading>
        <EmptyState
          icon={<LayoutList aria-hidden="true" />}
          headingLevel={2}
          title="Your storage can't keep lists yet"
          body="Everything on your shelf works as usual."
          primaryAction={
            <Button asChild>
              <Link href="/media">Go to your shelf</Link>
            </Button>
          }
        />
      </div>
    );
  return (
    <div className="media-lists">
      <div className="media-year-head">
        <AppHeading>Lists</AppHeading>
        <Button onClick={onNew} disabled={offline} variant="outline" className="media-new-list">
          <Plus size={16} aria-hidden="true" />
          New list
        </Button>
      </div>
      {lists.unavailable && <ListsError some={shown.length > 0} onRetry={onRetry} />}
      <ul className="media-list-cards" aria-label="Your lists">
        {next.length > 0 && (
          <li>
            <ListCard
              href={shelfHref({ status: "want", sort: "mine" })}
              title={
                <>
                  <ListOrdered size={16} aria-hidden="true" /> Up next
                </>
              }
              facts={`${next.length} ${next.length === 1 ? "title" : "titles"} you want to try, in your order`}
              items={next.map((record) => ({ id: record.id, record, title: record.data.title }))}
            />
          </li>
        )}
        {shown.map(({ list, view }) => (
          <li key={list.url}>
            <ListCard
              href={listHref(list)}
              title={list.data.title}
              facts={[listCount(view), isOpenToOthers(shared[list.url]) && "Shared"]
                .filter(Boolean)
                .join(" · ")}
              description={list.data.description}
              items={view.items}
            />
          </li>
        ))}
      </ul>
      {!shown.length && !lists.unavailable && (
        <EmptyState
          variant="first-use"
          icon={<LayoutList aria-hidden="true" />}
          headingLevel={2}
          title="Make a list"
          body="To watch with someone, for a long flight, or the best of a year. Put films, series, books and games together, in any order."
          primaryAction={
            <Button onClick={onNew} disabled={offline}>
              New list
            </Button>
          }
        />
      )}
      {children}
    </div>
  );
}

function ItemState({ item: { record, finished } }: { item: ListedItem }) {
  if (!record) return <span className="media-small">Not on your shelf</span>;
  const { data } = record;
  return (
    <span className="media-list-state">
      {finished ? (
        <span className="media-small media-list-done">
          <Check size={14} aria-hidden="true" />
          Finished
        </span>
      ) : (
        <span className="media-small">
          {(data.status === "in-progress" && progressLabel(data) && <ProgressText data={data} />) ||
            statusLabel(data.status, data.kind)}
        </span>
      )}
      {data.rating !== undefined && <Stars rating={data.rating} />}
    </span>
  );
}
function ItemRow({ item, index }: { item: ListedItem; index: number }) {
  const { record, title, note } = item;
  const content = (
    <>
      <span className="media-list-number" aria-hidden="true">
        {index + 1}
      </span>
      <MediaCover data={coverOf(item)} />
      <span className="media-row-main">
        <span className="media-row-title">{title}</span>
        {record && (
          <span className="media-small">
            {[KIND_LABELS[record.data.kind], record.data.creator, record.data.year]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <ItemState item={item} />
        {note && <span className="media-list-note">{note}</span>}
      </span>
    </>
  );
  return record ? (
    <Link href={itemHref(record)} className="media-list-item">
      {content}
    </Link>
  ) : (
    <div className="media-list-item">{content}</div>
  );
}
function ItemPoster({ item }: { item: ListedItem }) {
  const { record, title } = item;
  const content = (
    <>
      <MediaCover data={coverOf(item)} />
      <span className="media-poster-title">{title}</span>
    </>
  );
  return (
    <article className="media-poster">
      {record ? (
        <Link href={itemHref(record)} className="media-poster-link">
          {content}
        </Link>
      ) : (
        <div className="media-poster-link">{content}</div>
      )}
      <ItemState item={item} />
    </article>
  );
}
/** How much of a list is finished, as a bar. */
function Finished({ view }: { view: ListContents }) {
  if (!view.items.length) return null;
  const percent = Math.round((view.finished / view.items.length) * 100);
  return (
    <div className="media-list-progress">
      <div
        className="media-meter"
        role="progressbar"
        aria-label="Finished on this list"
        aria-valuemin={0}
        aria-valuemax={view.items.length}
        aria-valuenow={view.finished}
        aria-valuetext={`${view.finished} of ${view.items.length}`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="media-small">
        {view.finished} of {view.items.length} finished
      </span>
    </div>
  );
}
export function ListPage({
  list,
  covers,
  onEdit,
  onRetry,
}: {
  list: MediaList | undefined;
  covers: boolean;
  onEdit: (list: MediaList) => void;
  onRetry: () => void;
}) {
  const { records, lists, listActions, offline, finish, shared, share, checkSharing, stopSharing } =
    useMediaApp();
  const router = useRouter();
  const [preparing, setPreparing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [noting, setNoting] = useState<string>();
  const view = useMemo(
    () => (list ? viewList(list.data, records) : { items: [], finished: 0 }),
    [list, records],
  );
  if (!list)
    return lists.unavailable ? (
      <ListsError onRetry={onRetry} />
    ) : (
      <EmptyState
        headingLevel={2}
        title="This list isn't here"
        body="It may have been deleted."
        primaryAction={
          <Button asChild>
            <Link href={LISTS_HREF}>Go to your lists</Link>
          </Button>
        }
      />
    );
  const remove = async () => {
    if (await listActions.remove(list)) router.replace(LISTS_HREF);
  };
  const sharing = shared[list.url];
  const busy = offline || !!lists.saving || preparing || checking || sharing?.state === "ending";
  const askToDelete = async () => {
    if (isOpenToOthers(sharing)) return setDeleting(true);
    setChecking(true);
    try {
      if (await checkSharing(list)) setDeleting(true);
      else await remove();
    } catch {
      toast.error("Couldn't check who can open this list. It hasn't been deleted. Try again.");
    } finally {
      setChecking(false);
    }
  };
  const noted = view.items.find(({ id }) => id === noting);
  const copy = () =>
    void (async () => navigator.clipboard.writeText(listText(list.data, view)))().then(
      () => toast.success("Copied the list as text"),
      () => toast.error("Your browser didn't allow copying."),
    );
  return (
    <div className="media-list-page">
      <Link href={LISTS_HREF} className="media-back">
        <ChevronLeft className="suite-rtl-mirror" size={18} aria-hidden="true" />
        Lists
      </Link>
      <div className="media-year-head">
        <AppHeading>{list.data.title}</AppHeading>
        <div className="media-actions">
          {view.items.length > 0 && (
            <IconButton
              variant="ghost"
              label={covers ? "Show as a list" : "Show as covers"}
              onClick={() =>
                router.replace(`${listHref(list)}${covers ? "" : "&view=covers"}`, {
                  scroll: false,
                })
              }
            >
              {covers ? (
                <List size={20} aria-hidden="true" />
              ) : (
                <LayoutGrid size={20} aria-hidden="true" />
              )}
            </IconButton>
          )}
          {view.items.length > 0 && (
            <IconButton variant="ghost" label="Copy list as text" onClick={copy}>
              <Copy size={18} aria-hidden="true" />
            </IconButton>
          )}
          <IconButton
            variant="ghost"
            label="Share list"
            aria-busy={preparing}
            disabled={busy || lists.unavailable || sharing?.state === "stuck"}
            onClick={() => {
              if (preparing) return;
              setPreparing(true);
              void share(list).finally(() => setPreparing(false));
            }}
          >
            <Share2 size={18} aria-hidden="true" />
          </IconButton>
          <IconButton
            variant="ghost"
            label="Edit name and description"
            disabled={offline}
            onClick={() => onEdit(list)}
          >
            <Pencil size={18} aria-hidden="true" />
          </IconButton>
          <IconButton
            variant="ghost"
            label="Delete list"
            disabled={busy || lists.unavailable}
            aria-busy={checking}
            onClick={() => void askToDelete()}
          >
            <Trash2 size={18} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {list.data.description && <p className="media-list-intro">{list.data.description}</p>}
      <SharingPanel list={list} />
      <Finished view={view} />
      <AddByTyping list={list} />
      {view.items.length ? (
        <Arrange
          key={covers ? "covers" : "rows"}
          label={list.data.title}
          disabled={offline}
          direction={covers ? "across" : "down"}
          className={covers ? "media-grid media-arrange-grid" : "media-arrange"}
          move={(from, to) => listActions.change(list, moveListed(list.data, from, to))}
          items={view.items.map((item, index) => ({
            id: item.id,
            title: item.title,
            children: covers ? <ItemPoster item={item} /> : <ItemRow item={item} index={index} />,
            actions: (
              <>
                {item.record && isOpen(item.record.data) && (
                  <DropdownMenuItem onSelect={() => finish(item.record as MediaRecord)}>
                    Mark as finished
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setNoting(item.id)}>
                  {item.note ? "Edit note" : "Add a note"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => listActions.takeOff(list, [item.id], item.title)}>
                  Remove from this list
                </DropdownMenuItem>
              </>
            ),
          }))}
        />
      ) : (
        <EmptyState
          headingLevel={2}
          title="Nothing on it yet"
          body="Type a title above, or choose several on your shelf and add them together."
          primaryAction={
            <Button asChild variant="outline">
              <Link href="/media#shelf">Go to your shelf</Link>
            </Button>
          }
        />
      )}
      {deleting && (
        <Confirm
          title={`Delete '${list.data.title}'?`}
          body="The people you shared it with can't open it any more. You can undo deleting the list, but not the end of its sharing. Its titles stay on your shelf."
          action="Delete"
          busy="Deleting…"
          run={async () => {
            // First the others: a list that is gone could no longer say that they still see it.
            if (await stopSharing(list)) await remove();
          }}
          onClose={() => setDeleting(false)}
        />
      )}
      {noted && (
        <ListNoteDialog
          list={list}
          item={noted}
          title={noted.title}
          onClose={() => setNoting(undefined)}
        />
      )}
    </div>
  );
}
