// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import type { StoredPage, StoredSite } from "@jeswr/solid-publish";
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  Toaster,
} from "@jeswr/suite-ui";
import { Globe2, LayoutGrid, PenLine, Plus, Trash2 } from "lucide-react";
import { Suspense, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { RequiresOnline } from "@/shell/sync/requires-online";
import { pageUrlFor, siteKeyOf, siteUrlFor } from "../lib/address";
import { previewPages } from "../lib/preview";
import { PublishProvider, usePublish } from "../state/publish-context";
import { usePublishSearchItems } from "../state/use-search-items";
import { PageEditor } from "./page-editor";
import { goTo, PlaceLink, usePlace } from "./place";
import { copyLink } from "./public-link";
import { PublishWarnings } from "./publish-warnings";
import { PreviewDialog, SiteThumbnail } from "./site-preview";
import { SiteDialog } from "./site-settings";
import { changed, SiteView, siteStatus, startPage, When } from "./site-view";
import { TrashView } from "./trash-view";
import "./publish.css";

function Boot({
  error = false,
  retry = () => location.reload(),
  message,
}: {
  error?: boolean;
  retry?: () => void;
  message?: string | undefined;
}) {
  return (
    <AppFrame app="publish" sidebar={null}>
      <div className="pub-boot">
        <AppHeading>{error ? "Couldn't open Publish" : "Opening Publish"}</AppHeading>
        {error ? (
          <ErrorState error="unreachable" actions={{ retry }}>
            <p>
              {message ?? "Your sites couldn't be opened. Check your connection and try again."}
            </p>
          </ErrorState>
        ) : (
          <LoadingSkeleton label="Opening your sites" preset="list" />
        )}
      </div>
    </AppFrame>
  );
}
const STATUS = {
  public: "Public",
  private: "Private",
  closed: "Closed",
  unfinished: "Not finished",
};
/** One site at a glance: what it looks like, who can see it, and the next thing to do. */
export function SiteCard({ site, pages }: { site: StoredSite; pages: StoredPage[] }) {
  const { repository, session, snapshot } = usePublish();
  const [preview, setPreview] = useState(false);
  const status = siteStatus(site, pages, snapshot.closed);
  const live = pages.filter((page) => page.data.status === "published").length;
  const drafts = pages.length - live;
  const root = repository.publicUrl(site);
  const front = new URL("index.html", root).href;
  const content = useMemo(() => previewPages(pages), [pages]);
  const updated = new Date(
    pages.reduce(
      (latest, page) => Math.max(latest, +changed(page)),
      Math.max(+site.data.modified, +(site.look?.data.modified ?? site.data.modified)),
    ),
  );
  const look = {
    siteUrl: site.url,
    publicUrl: root,
    site: { ...site.data, look: site.look?.data },
    pages: content,
  };
  return (
    <article className="pub-site-card">
      <SiteThumbnail {...look} />
      <div className="pub-site-words">
        <h2>
          <PlaceLink to={{ site: siteKeyOf(site.url) }}>{site.data.name}</PlaceLink>
        </h2>
        {site.data.description && <p>{site.data.description}</p>}
        <p className="pub-muted">
          <span className="pub-status" data-state={status === "public" ? "published" : "draft"}>
            {STATUS[status]}
          </span>
          {live} published{drafts > 0 && `, ${drafts} ${drafts === 1 ? "draft" : "drafts"}`} ·
          Updated <When date={updated} />
        </p>
        <div className="pub-actions">
          <Button size="sm" onClick={() => startPage(site.url, "post")}>
            <Plus size={15} aria-hidden="true" />
            New post
          </Button>
          {status === "public" && session.mode !== "demo" ? (
            <Button size="sm" variant="outline" asChild>
              <a href={front} target="_blank" rel="noopener noreferrer">
                View site
              </a>
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setPreview(true)}>
              {status === "public" ? "View site" : "Preview"}
            </Button>
          )}
          {status === "public" && (
            <Button size="sm" variant="ghost" onClick={() => copyLink(front)}>
              Copy link
            </Button>
          )}
        </div>
      </div>
      <PreviewDialog
        {...look}
        open={preview}
        onClose={() => setPreview(false)}
        note={
          status === "public"
            ? "Your site as readers see it."
            : "Only you can see this. It is how your site will look once published."
        }
      />
    </article>
  );
}
function Workspace() {
  usePublishSearchItems();
  const { snapshot, workspace, session } = usePublish();
  const place = usePlace();
  const [creating, setCreating] = useState(false);
  const connection = useConnectionState();
  const siteUrl = place.site && siteUrlFor(session.storageUrl, place.site);
  const site = snapshot.sites.find((entry) => entry.url === siteUrl);
  const pages = (site && snapshot.pages[site.url]) || NO_PAGES;
  const pageUrl = siteUrl && place.page && pageUrlFor(siteUrl, place.page);
  const page = pages.find((entry) => entry.url === pageUrl);
  const ready = snapshot.status === "ready";
  // A failed save can reveal that another tab moved the page or site to Trash.
  // Keep this editor mounted, even if the browser could not keep a device copy.
  const editing = useRef<{ url: string; site: StoredSite; kind: StoredPage["data"]["kind"] }>(
    undefined,
  );
  useLayoutEffect(() => {
    if (pageUrl && site && (page || place.fresh)) {
      editing.current = { url: pageUrl, site, kind: page?.data.kind ?? place.fresh ?? "post" };
    } else if (editing.current?.url !== pageUrl) editing.current = undefined;
  }, [pageUrl, site, page, place.fresh]);
  const open = editing.current?.url === pageUrl ? editing.current : undefined;
  const editorSite = site ?? open?.site;
  if (ready && editorSite && pageUrl && (page || place.fresh || open))
    return (
      <PageEditor
        key={pageUrl}
        site={editorSite}
        pages={pages}
        url={pageUrl}
        stored={page}
        fresh={page?.data.kind ?? open?.kind ?? place.fresh ?? "post"}
      />
    );
  // An address that names nothing here: deleted, another account's, or mistyped.
  const lost = ready && ((place.site && !site) || pageUrl);
  // Where a link to something deleted leads instead.
  const inTrash =
    lost &&
    (snapshot.trash.sites.some((entry) => entry.url === siteUrl) ||
      (site && snapshot.trash.pages[site.url]?.some((entry) => entry.url === pageUrl)));
  const trash = place.view === "trash";
  /** The one thing to create from here: the sidebar's button, and the round one on phones. */
  const create =
    !ready || lost || trash
      ? undefined
      : site
        ? { label: "New post", disabled: false, onClick: () => startPage(site.url, "post") }
        : {
            label: "New site",
            disabled: connection !== "online",
            onClick: () => setCreating(true),
          };
  return (
    <AppFrame
      app="publish"
      sidebar={
        <div className="pub-sidebar">
          {create && (
            <Button disabled={create.disabled} onClick={create.onClick}>
              <Plus size={16} aria-hidden="true" />
              {create.label}
            </Button>
          )}
          <nav aria-label="Your sites">
            <PlaceLink to={{}} aria-current={place.site || trash ? undefined : "page"}>
              <LayoutGrid size={16} aria-hidden="true" />
              All sites
            </PlaceLink>
            {snapshot.sites.map((entry) => (
              <PlaceLink
                key={entry.url}
                to={{ site: siteKeyOf(entry.url) }}
                aria-current={site?.url === entry.url ? "page" : undefined}
              >
                <Globe2 size={16} aria-hidden="true" />
                {entry.data.name}
              </PlaceLink>
            ))}
            <PlaceLink to={{ view: "trash" }} aria-current={trash ? "page" : undefined}>
              <Trash2 size={16} aria-hidden="true" />
              Trash
            </PlaceLink>
          </nav>
        </div>
      }
    >
      <div className="pub-workspace">
        <PublishWarnings />
        {connection !== "online" && (
          <p className="pub-notice" role="status">
            You're offline. You can keep writing. Reconnect to save or publish.
          </p>
        )}
        {snapshot.invalid.length > 0 && (
          <p className="pub-notice" role="status">
            {snapshot.invalid.length === 1
              ? "One item couldn't be read. It has been left as it is."
              : `${snapshot.invalid.length} items couldn't be read. They have been left as they are.`}
          </p>
        )}
        {snapshot.error && ready && (
          <div className="pub-notice" role="alert">
            <p>{snapshot.error}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={snapshot.pending > 0 || connection !== "online"}
              onClick={() => void workspace.load()}
            >
              Reload
            </Button>
          </div>
        )}
        {snapshot.status === "loading" ? (
          <LoadingSkeleton label="Loading your sites" preset="grid" />
        ) : snapshot.status === "error" ? (
          <>
            <AppHeading>Couldn't open Publish</AppHeading>
            <ErrorState error="unreachable" actions={{ retry: () => void workspace.load() }}>
              <p>{snapshot.error}</p>
            </ErrorState>
          </>
        ) : inTrash ? (
          <>
            <AppHeading>This is in Trash</AppHeading>
            <p>Restore it there to open it again.</p>
            <Button onClick={() => goTo({ view: "trash" }, "replace")}>Open Trash</Button>
          </>
        ) : lost ? (
          <>
            <AppHeading>This isn't here</AppHeading>
            <p>It may have been deleted, or belong to another account.</p>
            <Button onClick={() => goTo(site ? { site: place.site as string } : {}, "replace")}>
              {site ? `Go to ${site.data.name}` : "See your sites"}
            </Button>
          </>
        ) : trash ? (
          <TrashView />
        ) : site ? (
          <SiteView key={site.url} site={site} pages={pages} />
        ) : (
          <>
            <AppHeading className="pub-heading">Sites</AppHeading>
            {snapshot.sites.length ? (
              <div className="pub-site-grid">
                {snapshot.sites.map((entry) => (
                  <SiteCard
                    key={entry.url}
                    site={entry}
                    pages={snapshot.pages[entry.url] ?? NO_PAGES}
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="Make a site of your own"
                body="A blog, a project, a page about you. Name it, write something, and share the link when you're ready."
                icon={<PenLine aria-hidden="true" />}
                primaryAction={
                  <RequiresOnline>
                    <Button onClick={() => setCreating(true)}>Create site</Button>
                  </RequiresOnline>
                }
              />
            )}
          </>
        )}
        <SiteDialog
          open={creating}
          close={() => setCreating(false)}
          created={(url) => {
            setCreating(false);
            goTo({ site: siteKeyOf(url) });
          }}
        />
      </div>
      {create && (
        <IconButton
          className="pub-fab"
          size="icon"
          label={create.label}
          disabled={create.disabled}
          onClick={create.onClick}
        >
          <Plus aria-hidden="true" />
        </IconButton>
      )}
    </AppFrame>
  );
}
const NO_PAGES: StoredPage[] = [];
function Session() {
  const state = usePodSessionState();
  if (state.status === "loading") return <Boot />;
  if (state.status === "error") return <Boot error />;
  if (state.status === "signed-out")
    return (
      <AppFrame app="publish" sidebar={null}>
        <div className="pub-boot">
          <AppHeading>Publish</AppHeading>
          <p>Sign in to open your sites.</p>
        </div>
      </AppFrame>
    );
  return (
    <PublishProvider
      key={`${state.session.mode}:${state.session.webId}`}
      session={state.session}
      // The rail and the header stay, whatever the storage does.
      fallback={(error, retry, message) => <Boot error={error} retry={retry} message={message} />}
    >
      <Suspense fallback={<Boot />}>
        <Workspace />
      </Suspense>
    </PublishProvider>
  );
}
export function PublishApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Session />
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
