// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  homePage,
  type PageData,
  pageUrl,
  type StoredPage,
  type StoredSite,
} from "@jeswr/solid-publish";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { ArrowDown, ArrowUp, Ellipsis, ExternalLink, Eye, Settings2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { formatAge, formatDateTime, formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { pageIdOf, siteKeyOf } from "../lib/address";
import { copyOf, devicePages, deviceStorage, working } from "../lib/editor";
import { previewPages } from "../lib/preview";
import { usePublish } from "../state/publish-context";
import { watchOpenSite } from "../state/watch-open-site";
import { Confirm, type Question, questions } from "./confirm";
import { deletePage, deleteSite } from "./deleting";
import { goTo, PlaceLink } from "./place";
import { copyLink, PublicLink } from "./public-link";
import { PreviewDialog, SiteThumbnail } from "./site-preview";
import { SiteDialog } from "./site-settings";

/** Open an empty page. Nothing is stored until something is written in it. */
export function startPage(siteUrl: string, kind: PageData["kind"]) {
  goTo({ site: siteKeyOf(siteUrl), page: crypto.randomUUID(), fresh: kind });
}
export const changed = (page: StoredPage) => working(page).modified;
/**
 * Taking a page down is several requests, and until the last one readers can still open it. So
 * nothing says that it is private before it is.
 */
export async function tellUnpublished(work: Promise<boolean>): Promise<void> {
  const notice = toast.loading("Unpublishing… Readers can still open it for a moment.");
  if (await work) toast.success("Unpublished. It is a private draft again.", { id: notice });
  else toast.dismiss(notice);
}
/** Whether readers can reach the site, or publishing it stopped part of the way. */
export function siteStatus(
  site: StoredSite,
  pages: readonly StoredPage[],
  closed: readonly string[],
) {
  if (closed.includes(site.url)) return "closed";
  if (site.data.publicUrl) return "public";
  return pages.some((page) => page.data.status === "published") ? "unfinished" : "private";
}
/** The state of the public copy, and one button to finish it if something went wrong. */
function Freshness({ site, pages }: { site: StoredSite; pages: readonly StoredPage[] }) {
  const { workspace, snapshot } = usePublish();
  const offline = useNeedsConnection();
  const behind = snapshot.outdated.includes(site.url);
  const status = siteStatus(site, pages, snapshot.closed);
  const unfinished = status === "unfinished";
  if (snapshot.pending && (behind || unfinished))
    return (
      <p className="pub-notice" role="status">
        Updating your public site…
      </p>
    );
  if (status === "closed")
    return (
      <div className="pub-notice" role="status">
        <p>
          {site.data.publicUrl
            ? "Readers can't open this site, because it was made private outside Publish. "
            : "Nobody else can read this site now. "}
          What you change here stays private too, until you make it public again with every
          published page.
        </p>
        <Button
          size="sm"
          disabled={offline.disabled || snapshot.pending > 0}
          title={offline.disabled ? offline.reason : undefined}
          onClick={async () => {
            if (await workspace.reopen(site.url)) toast.success("Your site is public again.");
          }}
        >
          Make it public again
        </Button>
      </div>
    );
  if (!behind && !unfinished) return null;
  async function finish() {
    if (!unfinished) return void workspace.updatePublic(site.url);
    // The first takes the whole site down; the rest only become drafts again.
    for (const page of pages)
      if (page.data.status === "published")
        if (!(await workspace.savePage(site.url, page.url, page.data, "unpublish"))) return;
    toast.success("Nothing of this site is public. Its pages are private drafts again.");
  }
  return (
    <div className="pub-notice" role="alert">
      <p>
        {unfinished
          ? "Publishing or deleting this site didn't finish, and some of it may be public. Make it private and publish the pages you want, or delete it."
          : "Some of your changes haven't reached your public site."}
      </p>
      <Button
        size="sm"
        disabled={offline.disabled}
        title={offline.disabled ? offline.reason : undefined}
        onClick={() => void finish()}
      >
        {unfinished ? "Make it private" : "Update now"}
      </Button>
    </div>
  );
}
export function SiteView({ site, pages }: { site: StoredSite; pages: StoredPage[] }) {
  const { workspace, repository, session, snapshot } = usePublish();
  const offline = useNeedsConnection();
  const [settings, showSettings] = useState(false);
  const [preview, setPreview] = useState<{ slug?: string }>();
  const [question, setQuestion] = useState<Question>();
  const [find, setFind] = useState("");
  useEffect(() => {
    if (!offline.disabled && !settings && !preview && !question)
      return watchOpenSite(session, workspace.revisit, site.url);
  }, [offline.disabled, settings, preview, question, session, site.url, workspace]);
  const root = repository.publicUrl(site);
  // Until readers can't open a page any more, it stays where it was.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, StoredPage>>(new Map());
  const status = leaving.size ? "public" : siteStatus(site, pages, snapshot.closed);
  const demo = session.mode === "demo";
  const content = useMemo(() => previewPages(pages), [pages]);
  const [deviceVersion, setDeviceVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setDeviceVersion((n) => n + 1);
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tab or the last pending save can change local storage
  const localPages = useMemo(
    () =>
      devicePages(
        deviceStorage(),
        session.webId,
        `${session.mode}:${session.storageUrl}`,
        site.url,
      ).filter((copy) => !pages.some((page) => page.url === copy.url)),
    [deviceVersion, session, site.url, pages],
  );
  const shown = pages.filter((page) =>
    working(page).title.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()),
  );
  const listed = shown.map((page) => leaving.get(page.url) ?? page);
  const drafts = listed
    .filter((page) => page.data.status === "draft")
    .sort((a, b) => Number(changed(b)) - Number(changed(a)));
  const live = listed.filter((page) => page.data.status === "published");
  const posts = live
    .filter((page) => page.data.kind === "post")
    .sort((a, b) => Number(b.data.published) - Number(a.data.published));
  const menu = live.filter((page) => page.data.kind === "page");
  const home = homePage(pages.map((page) => page.data));

  function move(url: string, step: number) {
    const ordered = pages.filter((page) => page.data.kind === "page").map((page) => page.url);
    const visible = menu.map((page) => page.url);
    const swap = visible[visible.indexOf(url) + step];
    if (!swap) return;
    const from = ordered.indexOf(url);
    const to = ordered.indexOf(swap);
    [ordered[from], ordered[to]] = [swap, url];
    void workspace.reorder(site.url, ordered);
  }
  async function unpublish(page: StoredPage) {
    setLeaving((all) => new Map(all).set(page.url, page));
    await tellUnpublished(
      workspace.savePage(site.url, page.url, page.data, "unpublish", false, page),
    );
    setLeaving((all) => new Map([...all].filter(([url]) => url !== page.url)));
  }
  /** A private draft with the same words and pictures, to start another from. */
  async function duplicate(page: StoredPage) {
    const copy = copyOf(working(page), pages);
    const { url, saved } = workspace.createPage(site.url, crypto.randomUUID(), copy);
    if (await saved)
      toast.success(`Made “${copy.title}”`, {
        action: {
          label: "Open",
          onClick: () => goTo({ site: siteKeyOf(site.url), page: pageIdOf(url) }),
        },
      });
  }
  function removeSite() {
    goTo({}, "replace");
    void deleteSite(workspace, site);
  }
  const address = (page: StoredPage) => pageUrl({ ...site.data, publicUrl: root }, page.data);
  const row = (page: StoredPage, meta: ReactNode, controls?: ReactNode) => {
    const { title } = working(page);
    const published = page.data.status === "published";
    return (
      <li key={page.url}>
        <div className="pub-page-info">
          <PlaceLink to={{ site: siteKeyOf(site.url), page: pageIdOf(page.url) }}>
            {title}
          </PlaceLink>
          <p className="pub-muted">
            {meta}
            {leaving.has(page.url) && (
              <span className="pub-status" data-state="published">
                Unpublishing…
              </span>
            )}
            {page.changes && (
              <span className="pub-status" data-state="changes">
                Unpublished changes
              </span>
            )}
          </p>
        </div>
        {controls}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton variant="ghost" label={`More for ${title}`}>
              <Ellipsis size={17} aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {published && status === "public" && (
              <>
                {demo ? (
                  <DropdownMenuItem onSelect={() => setPreview({ slug: page.data.slug })}>
                    View
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem asChild>
                    <a href={address(page)} target="_blank" rel="noopener noreferrer">
                      View on the web
                    </a>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => copyLink(address(page))}>
                  Copy link
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {published && (
              <DropdownMenuItem
                disabled={offline.disabled || leaving.has(page.url)}
                onSelect={() => setQuestion(questions.unpublish(title, () => void unpublish(page)))}
              >
                Unpublish
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={offline.disabled} onSelect={() => void duplicate(page)}>
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={offline.disabled}
              onSelect={() => void deletePage(workspace, site.url, page)}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    );
  };
  return (
    <>
      <header className="pub-site-header">
        <button
          type="button"
          className="pub-site-look"
          aria-label={`Preview ${site.data.name}`}
          onClick={() => setPreview({})}
        >
          <SiteThumbnail
            siteUrl={site.url}
            publicUrl={root}
            site={{ ...site.data, look: site.look?.data }}
            pages={content}
          />
        </button>
        <div className="pub-site-about">
          <AppHeading>{site.data.name}</AppHeading>
          {site.data.description && <p>{site.data.description}</p>}
          {status === "public" ? (
            <PublicLink
              url={new URL("index.html", root).href}
              onPreview={demo ? () => setPreview({}) : undefined}
            />
          ) : (
            status === "private" && (
              <p className="pub-muted">Only you can see this site. Publish a page to open it up.</p>
            )
          )}
          <div className="pub-actions">
            <Button variant="outline" onClick={() => startPage(site.url, "page")}>
              New page
            </Button>
            {status === "public" && !demo ? (
              <Button variant="outline" asChild>
                <a
                  href={new URL("index.html", root).href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  View site
                </a>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setPreview({})}>
                <Eye size={16} aria-hidden="true" />
                {status === "public" ? "View site" : "Preview"}
              </Button>
            )}
            <Button variant="outline" onClick={() => showSettings(true)}>
              <Settings2 size={16} aria-hidden="true" />
              Settings
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton variant="ghost" label="More for this site">
                  <Ellipsis size={17} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  variant="destructive"
                  disabled={offline.disabled}
                  onSelect={removeSite}
                >
                  Delete site
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <Freshness site={site} pages={pages} />
      {localPages.length > 0 && (
        <PageGroup name="On this device" note="Open a draft to finish saving it.">
          {localPages.map(({ id, kind, title }) => (
            <li key={id}>
              <div className="pub-page-info">
                <PlaceLink to={{ site: siteKeyOf(site.url), page: id, fresh: kind }}>
                  {title}
                </PlaceLink>
                <p className="pub-muted">{kind === "page" ? "Page" : "Post"} · Private draft</p>
              </div>
            </li>
          ))}
        </PageGroup>
      )}
      {pages.length === 0 && localPages.length === 0 ? (
        <EmptyState
          title="Write your first post"
          body="It saves by itself and stays private until you choose Publish."
          primaryAction={<Button onClick={() => startPage(site.url, "post")}>Start writing</Button>}
        />
      ) : (
        <>
          {pages.length > 8 && (
            <Input
              className="pub-find"
              type="search"
              aria-label="Find a post or page"
              placeholder="Find a post or page"
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          )}
          {shown.length === 0 && <p role="status">Nothing is called “{find.trim()}”.</p>}
          {drafts.length > 0 && (
            <PageGroup name="Drafts" note="Only you can see these.">
              {drafts.map((page) =>
                row(
                  page,
                  <>
                    {page.data.kind === "post" ? "Post" : "Page"}, last changed{" "}
                    <When date={changed(page)} />
                  </>,
                ),
              )}
            </PageGroup>
          )}
          {posts.length > 0 && (
            <PageGroup name="Posts">
              {posts.map((page) =>
                row(page, formatDay((page.data.published as Date).toISOString().slice(0, 10))),
              )}
            </PageGroup>
          )}
          {menu.length > 0 && (
            <PageGroup
              name="Pages"
              note={menu.length > 1 ? "In the order of your site's menu." : undefined}
            >
              {menu.map((page, index) =>
                row(
                  page,
                  page.data === home ? "Your front page, until you publish a post" : "In the menu",
                  menu.length > 1 && !find.trim() && (
                    <div className="pub-order">
                      <IconButton
                        variant="ghost"
                        label={`Move ${page.data.title} up`}
                        disabled={offline.disabled || index === 0}
                        onClick={() => move(page.url, -1)}
                      >
                        <ArrowUp size={16} aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        variant="ghost"
                        label={`Move ${page.data.title} down`}
                        disabled={offline.disabled || index === menu.length - 1}
                        onClick={() => move(page.url, 1)}
                      >
                        <ArrowDown size={16} aria-hidden="true" />
                      </IconButton>
                    </div>
                  ),
                ),
              )}
            </PageGroup>
          )}
        </>
      )}
      <SiteDialog open={settings} close={() => showSettings(false)} site={site} pages={pages} />
      <PreviewDialog
        open={preview !== undefined}
        onClose={() => setPreview(undefined)}
        siteUrl={site.url}
        publicUrl={root}
        site={{ ...site.data, look: site.look?.data }}
        pages={content}
        {...(preview?.slug ? { start: preview.slug } : {})}
        note={
          pages.length === 0
            ? "An example. Your own posts take its place."
            : status === "public"
              ? "Your site as readers see it."
              : "Only you can see this. It is how your site will look once published."
        }
      />
      <Confirm question={question} close={() => setQuestion(undefined)} />
    </>
  );
}
/** How long ago something changed here, with the moment itself a pointer away. */
export function When({ date }: { date: Date }) {
  return (
    <time dateTime={date.toISOString()} title={formatDateTime(date)}>
      {formatAge(date)}
    </time>
  );
}
function PageGroup({
  name,
  note,
  children,
}: {
  name: string;
  note?: string | undefined;
  children: ReactNode;
}) {
  return (
    <section className="pub-group" aria-label={name}>
      <h2>
        {name}
        {note && <span className="pub-muted">{note}</span>}
      </h2>
      <ul className="pub-page-list">{children}</ul>
    </section>
  );
}
