// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Someone else's list, to look at and to take titles from. */
import {
  type MediaRecord,
  mediaImportKey,
  type SharedMediaList,
  type SharedMediaTitle,
} from "@jeswr/solid-media-log";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { Check, Image as ImageIcon, LayoutList, Plus } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useForeignOwner } from "@/apps/drive/state/foreign-owner";
import { mayOpen, sharedFetch } from "@/apps/recipes/lib/shared-recipe";
import { OtherPodFailure, WrongItem } from "@/components/other-pod-failure";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { rememberOpenedItem } from "@/lib/other-pods/opened-items";
import type { PodSession } from "@/lib/session/pod-session";
import { AppHeading } from "@/shell/app-frame";
import { itemHref } from "../lib/links";
import { LISTS_HREF } from "../lib/lists";
import { descriptionOf } from "../lib/shared/address";
import { entryOf, kindOf, publicCover } from "../lib/shared/contents";
import { openedKey, readSharedList } from "../lib/shared/open";
import { KIND_LABELS, onePerWork, statusLabel } from "../lib/view";
import { useLocalImage, useNear, webCover } from "./cover";
import { CoverArt } from "./cover-art";

/** The reader's own shelf, which titles can be put on. */
export interface OwnShelf {
  records: readonly MediaRecord[];
  /** It was read in full, and can be changed. */
  ready: boolean;
  add: (item: SharedMediaTitle, status: "want" | "finished") => Promise<void>;
  addAll: (items: readonly SharedMediaTitle[]) => Promise<void>;
}
const DONE_LABELS = {
  film: "Seen it",
  tv: "Seen it",
  episode: "Seen it",
  book: "Read it",
  game: "Played it",
} as const;

/** The same page without a list: only the words and the way on differ. */
export function NoSharedList({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <>
      <AppHeading className="sr-only">Shared list</AppHeading>
      <EmptyState
        icon={<LayoutList aria-hidden="true" />}
        headingLevel={2}
        title={title}
        body={body}
        primaryAction={action}
      />
    </>
  );
}

function unavailable(error: unknown): boolean {
  return (
    error instanceof WrongItem ||
    (error instanceof Error &&
      "status" in error &&
      (error.status === 401 ||
        error.status === 403 ||
        error.status === 404 ||
        error.status === 410))
  );
}
/** Reads the list, and again when the reader comes back to the page. */
function useList(session: PodSession | undefined, folder: string, allowed: boolean) {
  const fetch = useMemo(() => sharedFetch(session), [session]);
  const [read, setRead] = useState<{ list?: SharedMediaList; error?: unknown }>({});
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again
  useEffect(() => {
    if (!allowed) return;
    let latest = 0;
    let confirmed = 0;
    let live = true;
    const look = async (first: boolean) => {
      const request = ++latest;
      const next = await readSharedList(fetch, folder).then(
        (list) => (list ? { list } : { error: new WrongItem() }),
        (error: unknown) => ({ error }),
      );
      // A connection failure says nothing about access. Only a successful
      // newer read can supersede a refusal from an overlapping refresh.
      const refused = "error" in next && unavailable(next.error);
      if (!live || request < confirmed || (request !== latest && !refused)) return;
      if (refused || "list" in next) confirmed = request;
      setRead((current) =>
        !first && "error" in next && !refused && (current.list || unavailable(current.error))
          ? current
          : next,
      );
    };
    setRead((now) => (now.list ? now : {}));
    void look(true);
    const again = () => {
      if (document.visibilityState === "visible") void look(false);
    };
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      live = false;
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, [fetch, folder, allowed, attempt]);
  return { ...read, retry: () => setAttempt((now) => now + 1) };
}

export function SharedList({
  session,
  folder,
  shelf,
  back,
  signIn,
}: {
  /** Absent for a reader without an account. */
  session?: PodSession | undefined;
  folder: string;
  shelf?: OwnShelf | undefined;
  /** The way to the reader's own lists. */
  back: ReactNode;
  /** For a reader without an account: a link to sign in, with this label. */
  signIn?: ((label: string) => ReactNode) | undefined;
}) {
  const allowed = mayOpen(session, folder);
  const { list, error, retry } = useList(session, folder, allowed);
  const own = !!session && folder.startsWith(session.storageUrl);
  const owner = useForeignOwner(session, folder, allowed && !!list && !own);
  const { host } = new URL(folder);
  const name = list?.title;
  useEffect(() => {
    if (!session || session.active?.() === false || own || name === undefined) return;
    rememberOpenedItem(() => localStorage, openedKey(session.webId, session), {
      url: folder,
      name,
      ...(owner ? { owner } : {}),
      opened: Date.now(),
    });
  }, [session, own, folder, name, owner]);

  if (isDemoAddress(folder) && session?.mode !== "demo")
    return (
      <NoSharedList
        title="This list is part of the demo"
        body="The demo exists only in the browser it was opened in, so its links don't work elsewhere."
        action={back}
      />
    );
  if (!allowed)
    return (
      <NoSharedList
        title="This link can't be opened"
        body="Links to other people's lists start with https:// and a public address. Ask for a new link."
        action={back}
      />
    );
  if (list)
    return (
      <List
        folder={folder}
        list={list}
        storageUrl={session?.storageUrl ?? folder}
        shelf={own ? undefined : shelf}
        from={own ? undefined : owner ? `Shared by ${owner} (${host})` : `Shared from ${host}`}
        signIn={signIn}
      />
    );
  if (!error) return <LoadingSkeleton preset="list" label="Opening the shared list" />;
  const status = error instanceof Error && "status" in error ? error.status : undefined;
  if (own && (status === 404 || status === 410))
    return (
      <NoSharedList
        title="This list is no longer shared"
        body="You stopped sharing it. Your own list is where it was."
        action={back}
      />
    );
  if (session)
    return (
      <OtherPodFailure
        session={session}
        url={folder}
        error={error}
        kind="list"
        addresses={[descriptionOf(folder)]}
        back={back}
        onGranted={retry}
        onRetry={retry}
      />
    );
  if (status === 401 || status === 403)
    return (
      <NoSharedList
        title="This list is private"
        body="If it was shared with you, sign in to open it with your account."
        action={signIn?.("Sign in")}
      />
    );
  if (status === 404 || status === 410 || error instanceof WrongItem)
    return (
      <NoSharedList
        title="This list is no longer shared"
        body="The person who sent the link has stopped sharing it, or the link is incomplete."
        action={back}
      />
    );
  return <ErrorState error="unreachable" actions={{ retry }} />;
}

/** The drawn cover, or the picture on the web once the reader has asked for those. */
function Cover({ item, load }: { item: SharedMediaTitle; load: boolean }) {
  const [ref, near] = useNear<HTMLDivElement>();
  const picture = useLocalImage(load && near ? item.cover : undefined, webCover);
  return (
    <div className="media-cover" ref={ref}>
      {picture.src ? (
        // biome-ignore lint/performance/noImgElement: local object URL
        <img src={picture.src} alt="" draggable={false} onError={picture.fail} />
      ) : (
        <CoverArt title={item.title} kind={kindOf(item)} creator={item.creator} />
      )}
    </div>
  );
}

function List({
  folder,
  list,
  storageUrl,
  shelf,
  from,
  signIn,
}: {
  folder: string;
  list: SharedMediaList;
  storageUrl: string;
  shelf: OwnShelf | undefined;
  /** Undefined for the reader's own. */
  from: string | undefined;
  signIn?: ((label: string) => ReactNode) | undefined;
}) {
  // The sender may have edited the file directly. Never turn a cover
  // address they supplied into a private read on the reader's own pod.
  const items = useMemo(
    () =>
      list.items.map((item) => ({
        ...item,
        cover: publicCover(item.cover, storageUrl),
      })),
    [list, storageUrl],
  );
  const [pictures, setPictures] = useState<ReadonlySet<string>>(new Set());
  const [addingAll, setAddingAll] = useState(false);
  const mine = useMemo(
    () =>
      new Map(
        onePerWork(shelf?.records ?? []).map((record) => [mediaImportKey(record.data), record]),
      ),
    [shelf?.records],
  );
  const recordOf = (item: SharedMediaTitle) => mine.get(mediaImportKey(entryOf(item)));
  const missing = items.filter((item) => !recordOf(item));
  const pending = items.flatMap(({ cover }) => (cover && !pictures.has(cover) ? [cover] : []));
  const sites = [...new Set(pending.map((url) => new URL(url).host))];
  return (
    <div className="media-list-page" data-shared={folder}>
      <div className="media-year-head">
        <AppHeading>{list.title}</AppHeading>
        {shelf && missing.length > 1 && (
          <Button
            variant="outline"
            disabled={!shelf.ready || addingAll}
            onClick={() => {
              setAddingAll(true);
              void shelf.addAll(missing).finally(() => setAddingAll(false));
            }}
          >
            <Plus size={16} aria-hidden="true" />
            {missing.length === items.length
              ? `Add all ${items.length}`
              : `Add the other ${missing.length}`}
          </Button>
        )}
        {signIn?.("Sign in to keep titles")}
      </div>
      <p className="media-small">
        {[from, `${items.length} ${items.length === 1 ? "title" : "titles"}`]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {!from && (
        <p className="media-notice">
          This is what the people you shared it with see.
          <Link href={LISTS_HREF}>Go to your own lists</Link>
        </p>
      )}
      {list.description && <p className="media-list-intro">{list.description}</p>}
      {sites.length > 0 && (
        <p className="media-notice">
          <ImageIcon size={16} aria-hidden="true" />
          <span>
            {sites.length === 1
              ? `Some covers are on ${sites[0]}. Loading them lets that site see that you looked.`
              : `Some covers are on ${sites.length} other sites. Loading them lets those sites see that you looked.`}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setPictures(new Set(items.flatMap(({ cover }) => (cover ? [cover] : []))))
            }
          >
            Load the covers
          </Button>
        </p>
      )}
      {items.length ? (
        <ol className="media-shared-items" aria-label={list.title}>
          {items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a title has only its place
            <li key={index}>
              <div className="media-list-item">
                <span className="media-list-number" aria-hidden="true">
                  {index + 1}
                </span>
                <Cover item={item} load={!!item.cover && pictures.has(item.cover)} />
                <span className="media-row-main">
                  <span className="media-row-title">{item.title}</span>
                  <span className="media-small">
                    {[item.kind && KIND_LABELS[item.kind], item.creator, item.year]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {item.note && <span className="media-list-note">{item.note}</span>}
                </span>
              </div>
              {shelf && <Take item={item} shelf={shelf} record={recordOf(item)} />}
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          headingLevel={2}
          title="Nothing on it yet"
          body="Titles appear here when they are put on the list."
        />
      )}
    </div>
  );
}
/** Puts one title on the reader's own shelf, or says that it is there. */
function Take({
  item,
  shelf,
  record,
}: {
  item: SharedMediaTitle;
  shelf: OwnShelf;
  record: MediaRecord | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const kind = kindOf(item);
  if (record)
    return (
      <Link href={itemHref(record)} className="media-shared-mine">
        <Check size={14} aria-hidden="true" />
        <span>
          {statusLabel(record.data.status, record.data.kind)}
          <span className="sr-only">: {item.title}, on your shelf</span>
        </span>
      </Link>
    );
  const add = (status: "want" | "finished") => {
    setBusy(true);
    shelf
      .add(item, status)
      .catch(() => {
        if (live.current) toast.error(`Couldn't add ${item.title}. Try again.`);
      })
      .finally(() => setBusy(false));
  };
  return (
    <span className="media-shared-take">
      <Button
        size="sm"
        variant="outline"
        disabled={!shelf.ready || busy}
        aria-label={`${statusLabel("want", kind)}: ${item.title}`}
        onClick={() => add("want")}
      >
        <Plus size={14} aria-hidden="true" />
        {statusLabel("want", kind)}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!shelf.ready || busy}
        aria-label={`${DONE_LABELS[kind]}: ${item.title}`}
        onClick={() => add("finished")}
      >
        {DONE_LABELS[kind]}
      </Button>
    </span>
  );
}
