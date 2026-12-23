// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type PageData, pageUrl, type StoredPage, type StoredSite } from "@jeswr/solid-publish";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, Ellipsis, Eye } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { AppFrame } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type OpenedBody, openBody } from "../lib/body/parse";
import {
  draftKey,
  type EditorDraft,
  editorDraft,
  editorPage,
  followTitle,
  forgetDraft,
  freshPage,
  keepDraft,
  publishProblem,
  recoverDraft,
  sameDraft,
  savable,
  UNTITLED,
  undescribedPictures,
  working,
} from "../lib/editor";
import { ownPictures } from "../lib/pictures";
import { previewPages } from "../lib/preview";
import { pageIdOf, siteKeyOf } from "../lib/route";
import { type Autosave, createAutosave, type SaveState } from "../state/autosave";
import { usePublish } from "../state/publish-context";
import { BodyEditor, type BodyEditorHandle } from "./body-editor";
import { Confirm, type Question, questions } from "./confirm";
import { PageDetails } from "./page-details";
import { goTo } from "./place";
import { preparePicture } from "./prepare-picture";
import { rememberPicture } from "./private-pictures";
import { copyLink, PublicLink } from "./public-link";
import { PreviewDialog } from "./site-preview";

function deviceStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
const stamp = (page: StoredPage) => working(page).modified.toISOString();

/** Where the author's words start: this device's unsaved copy if it has one, else storage. */
function useStart(key: string, stored: StoredPage | undefined, blank: PageData) {
  return useState(() => {
    const saved = editorDraft(stored ? working(stored) : blank);
    const kept = recoverDraft(deviceStorage(), key);
    const base = stored ? stamp(stored) : "";
    const differs = kept !== undefined && !sameDraft(kept.draft, saved);
    return {
      draft: differs ? kept.draft : saved,
      dirty: differs,
      base,
      // Written here from one version, while another was saved elsewhere.
      conflict: differs && stored !== undefined && kept.base !== base,
    };
  })[0];
}
export function PageEditor({
  site,
  pages,
  url,
  stored,
  fresh,
}: {
  site: StoredSite;
  pages: readonly StoredPage[];
  url: string;
  stored: StoredPage | undefined;
  /** What to create with the first words, while nothing is stored. */
  fresh: PageData["kind"];
}) {
  const { session, workspace, repository } = usePublish();
  const online = useConnectionState() === "online";
  const key = draftKey(session.webId, `${session.mode}:${session.storageUrl}`, url);
  const [blank] = useState(() => freshPage(fresh, pages));
  const start = useStart(key, stored, blank);
  const [draft, setDraft] = useState(start.draft);
  const [opened, setOpened] = useState<{ body: OpenedBody; version: number }>(() => ({
    body: openBody(start.draft.body),
    version: 0,
  }));
  const [state, setState] = useState<SaveState>("saved");
  const [onDevice, setOnDevice] = useState(true);
  const [conflict, setConflict] = useState(start.conflict);
  const [details, setDetails] = useState(false);
  const [preview, setPreview] = useState<PageData[]>();
  const [publishing, setPublishing] = useState<"ask" | "working" | "done">();
  const [question, setQuestion] = useState<Question>();
  const body = useRef<BodyEditorHandle>(null);

  const page = stored?.data ?? blank;
  const published = page.status === "published";
  const others = pages.filter((entry) => entry.url !== url);
  const taken = others.flatMap((entry) => [
    entry.data.slug,
    ...(entry.changes ? [entry.changes.data.slug] : []),
  ]);
  const root = repository.publicUrl(site);
  const siteKey = siteKeyOf(site.url);

  // Saving runs on after this screen closes, so it reads everything it needs from here.
  const now = useRef({ draft, taken, online, conflict, base: start.base });
  now.current = { ...now.current, taken, online, conflict };
  const autosave = useRef<Autosave<EditorDraft>>(undefined);
  function current(): StoredPage | undefined {
    return workspace.getSnapshot().pages[site.url]?.find((entry) => entry.url === url);
  }
  async function save(value: EditorDraft): Promise<boolean> {
    if (!now.current.online || now.current.conflict) return false;
    const at = new Date();
    const before = current();
    const from = before ? working(before) : blank;
    let data: PageData;
    try {
      data = savable(from, value, now.current.taken, at);
    } catch {
      return false;
    }
    const saved = await (before
      ? workspace.savePage(site.url, url, data, "draft")
      : workspace.createPage(site.url, pageIdOf(url), data).saved);
    const after = current();
    if (saved || (after && stamp(after) === at.toISOString())) {
      now.current.base = at.toISOString();
      // An address still being typed isn't stored, so this device goes on remembering it.
      if (sameDraft(now.current.draft, value) && data.slug === value.slug)
        forgetDraft(deviceStorage(), key);
      else keepDraft(deviceStorage(), key, now.current.draft, at);
      return true;
    }
    if (after && stamp(after) !== now.current.base) setConflict(true);
    return false;
  }
  const saver = useRef(save);
  saver.current = save;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one saver for as long as the page is open
  useEffect(() => {
    const made = createAutosave<EditorDraft>((value) => saver.current(value), setState);
    autosave.current = made;
    if (start.dirty && !start.conflict) made.change(start.draft);
    const leaving = () => {
      if (document.visibilityState === "hidden") void made.flush();
    };
    document.addEventListener("visibilitychange", leaving);
    return () => {
      document.removeEventListener("visibilitychange", leaving);
      made.dispose();
    };
  }, []);
  useEffect(() => {
    if (online) void autosave.current?.flush();
  }, [online]);
  // Once something is stored, a reload no longer needs to know that the page began empty.
  const exists = stored !== undefined && stored.etag !== "";
  useEffect(() => {
    if (exists && location.search.includes("new="))
      goTo({ site: siteKey, page: pageIdOf(url) }, "replace");
  }, [exists, siteKey, url]);

  function change(fields: Partial<EditorDraft>) {
    const last = now.current.draft;
    const next = { ...last, ...fields };
    if (fields.title !== undefined && !page.published)
      next.slug = followTitle(last, fields.title, page.kind, now.current.taken);
    if (sameDraft(next, last)) return;
    now.current.draft = next;
    setDraft(next);
    setOnDevice(keepDraft(deviceStorage(), key, next, new Date(now.current.base || page.modified)));
    if (!now.current.conflict) autosave.current?.change(next);
  }
  /** Show another version, forgetting what was typed over it. */
  function show(value: PageData, base: string) {
    const next = editorDraft(value);
    autosave.current?.settle();
    forgetDraft(deviceStorage(), key);
    now.current = { ...now.current, draft: next, base, conflict: false };
    setConflict(false);
    setDraft(next);
    setOpened((last) => ({ body: openBody(next.body), version: last.version + 1 }));
  }
  function keepMine() {
    const other = current();
    if (other) now.current.base = stamp(other);
    now.current.conflict = false;
    setConflict(false);
    autosave.current?.change(now.current.draft);
    void autosave.current?.flush();
  }
  async function addPicture(file: File): Promise<string> {
    if (!now.current.online) throw new TypeError("Reconnect to add a picture.");
    const ready = await preparePicture(file);
    const address = await workspace.addPicture(site.url, ready).catch(() => {
      throw new TypeError(`“${file.name}” couldn't be saved. Check your connection and try again.`);
    });
    await rememberPicture(session, address, ready);
    return address;
  }

  const today = new Date().toISOString().slice(0, 10);
  const problem = publishProblem(draft, taken, today);
  const upToDate = published && !stored?.changes && state === "saved" && !conflict;
  function askToPublish() {
    if (problem) {
      toast.error(problem, { id: "publish-problem" });
      if (draft.title.trim()) setDetails(true);
      else document.getElementById("pub-title")?.focus();
      return;
    }
    if (published) void publish();
    else setPublishing("ask");
  }
  async function publish() {
    if (!published) setPublishing("working");
    const saved = await autosave.current?.flush();
    const latest = current();
    const failed = () => setPublishing(undefined);
    if (!saved || !latest) return failed();
    const data = editorPage(working(latest), now.current.draft, new Date());
    if (!(await workspace.savePage(site.url, url, data, "publish", true))) return failed();
    const live = current() as StoredPage;
    now.current.base = stamp(live);
    // The day it was published is filled in now, unless the author has typed since.
    if (!now.current.draft.published) {
      now.current.draft = { ...now.current.draft, published: editorDraft(live.data).published };
      setDraft(now.current.draft);
    }
    if (published)
      toast.success("Your page is up to date.", {
        ...(session.mode === "demo"
          ? {}
          : {
              action: {
                label: "View",
                onClick: () => window.open(address(live.data), "_blank", "noopener"),
              },
            }),
      });
    else setPublishing("done");
  }
  /** The page as it is written now, on the site as it is. */
  function openPreview() {
    const words = { ...draft, title: draft.title || UNTITLED[page.kind] };
    setPreview(previewPages(pages, { url, data: savable(page, words, taken, new Date()) }));
  }
  const address = (data: PageData) => pageUrl({ ...site.data, publicUrl: root }, data);
  async function unpublish() {
    if (!(await autosave.current?.flush())) return;
    if (await workspace.savePage(site.url, url, page, "unpublish")) {
      const draftNow = current();
      if (draftNow) now.current.base = stamp(draftNow);
      toast.success("Unpublished. It is a private draft again.");
    }
  }
  async function discard() {
    autosave.current?.settle();
    if (await workspace.savePage(site.url, url, page, "discard")) {
      show(page, page.modified.toISOString());
      toast.success("Your changes were dropped.");
    }
  }
  async function remove() {
    autosave.current?.settle();
    forgetDraft(deviceStorage(), key);
    goTo({ site: siteKey }, "replace");
    if (!current()) return;
    // Let a save already on its way finish first, or it would find its page gone.
    if (await workspace.deletePage(site.url, url)) toast.success("Deleted.");
  }

  const status = conflict
    ? "Not saved"
    : online
      ? {
          saved: exists ? "Saved" : "",
          unsaved: "Saving soon…",
          saving: "Saving…",
          failed: "Not saved",
        }[state]
      : "Offline";
  const pictures = ownPictures(`${draft.body}\n${draft.image}`, site.url).length;
  const undescribed = undescribedPictures(draft.body);
  return (
    <AppFrame
      app="publish"
      editor
      sidebar={null}
      pageTitle={draft.title || UNTITLED[page.kind]}
      context={
        <div className="pub-editor-context">
          <IconButton
            variant="ghost"
            label={`Back to ${site.data.name}`}
            onClick={() => goTo({ site: siteKey })}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </IconButton>
          <span className="pub-status" data-state={published ? "published" : "draft"}>
            {published ? (upToDate ? "Published" : "Unpublished changes") : "Draft"}
          </span>
          <span
            className="pub-save-state"
            role="status"
            data-state={online && !conflict ? state : "failed"}
          >
            {status}
          </span>
        </div>
      }
      actions={
        <div className="pub-editor-actions">
          <IconButton variant="ghost" label="Preview" onClick={() => openPreview()}>
            <Eye size={18} aria-hidden="true" />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="ghost" label="More">
                <Ellipsis size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {published && (
                <>
                  {session.mode !== "demo" && (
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
                  <DropdownMenuItem
                    disabled={!online || upToDate}
                    onSelect={() =>
                      setQuestion({
                        title: "Drop your changes?",
                        body: "Everything written since this page was last published goes, and you are back to what readers see.",
                        action: "Drop changes",
                        run: () => void discard(),
                      })
                    }
                  >
                    Go back to the published version
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!online}
                    onSelect={() =>
                      setQuestion(questions.unpublish(page.title, () => void unpublish()))
                    }
                  >
                    Unpublish
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem
                variant="destructive"
                disabled={!online}
                onSelect={() =>
                  setQuestion(
                    questions.deletePage(draft.title || page.title, published, () => void remove()),
                  )
                }
              >
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button disabled={!online || conflict || upToDate} onClick={askToPublish}>
            {published ? "Update" : "Publish"}
          </Button>
        </div>
      }
      detailsTitle="Details"
      detailsOpen={details}
      onDetailsOpenChange={setDetails}
      details={
        <PageDetails
          draft={draft}
          change={change}
          kind={page.kind}
          taken={taken}
          knownTags={[...new Set(others.flatMap((entry) => entry.data.keywords ?? []))].sort()}
          siteUrl={site.url}
          publicUrl={root}
          publishedSlug={published ? page.slug : undefined}
          addPicture={addPicture}
        />
      }
    >
      <div className="pub-editor">
        {conflict && (
          <div className="pub-conflict" role="alert">
            <p>
              This page was also changed in another tab or on another device, so what you have here
              isn't saved.
            </p>
            <div className="pub-actions">
              <Button size="sm" disabled={!online} onClick={keepMine}>
                Keep this version
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const other = current();
                  if (other) show(working(other), stamp(other));
                }}
              >
                Use the other version
              </Button>
            </div>
          </div>
        )}
        {!conflict && (!online || state === "failed") && (
          <div className="pub-conflict" role="status">
            <p>
              {online ? "Your last changes couldn't be saved. " : "You're offline. "}
              {onDevice
                ? online
                  ? "They are kept on this device."
                  : "Your writing is kept on this device until you reconnect."
                : "This device can't keep a copy, so leave this tab open."}
            </p>
            {online && (
              <Button size="sm" variant="outline" onClick={() => void autosave.current?.flush()}>
                Try again
              </Button>
            )}
          </div>
        )}
        <BodyEditor
          key={opened.version}
          ref={body}
          opened={opened.body}
          siteUrl={site.url}
          theme={site.data.theme}
          cover={draft.image}
          onCover={(image) => change({ image })}
          onChange={(text) => change({ body: text })}
          addPicture={addPicture}
          before={
            <TitleField
              value={draft.title}
              kind={page.kind}
              onChange={(title) => change({ title })}
              onDone={() => body.current?.focus()}
            />
          }
        />
      </div>
      <Confirm question={question} close={() => setQuestion(undefined)} />
      <PreviewDialog
        open={preview !== undefined}
        onClose={() => setPreview(undefined)}
        siteUrl={site.url}
        publicUrl={root}
        site={site.data}
        pages={preview ?? []}
        start={preview?.at(-1)?.slug ?? page.slug}
        note="Only you can see this. It is how the page will look once published."
      />
      <Dialog
        open={publishing !== undefined}
        onOpenChange={(open) => !open && publishing !== "working" && setPublishing(undefined)}
      >
        <DialogContent className="pub-publish">
          {publishing === "done" ? (
            <>
              <DialogHeader>
                <DialogTitle>“{page.title}” is live</DialogTitle>
                <DialogDescription>Anyone with this link can read it.</DialogDescription>
              </DialogHeader>
              <PublicLink
                url={address(page)}
                onPreview={
                  session.mode === "demo"
                    ? () => {
                        setPublishing(undefined);
                        openPreview();
                      }
                    : undefined
                }
              />
              {session.mode === "demo" && (
                <p className="pub-muted">
                  This is a demo, so the link only opens a preview. With your own account it is a
                  real page on the web.
                </p>
              )}
              <div className="pub-actions pub-actions-end">
                <Button variant="outline" onClick={() => goTo({ site: siteKey })}>
                  Go to the site
                </Button>
                <Button onClick={() => setPublishing(undefined)}>Keep writing</Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Publish “{draft.title}”?</DialogTitle>
                <DialogDescription>Anyone on the web will be able to read:</DialogDescription>
              </DialogHeader>
              <ul className="pub-public-list">
                <li>
                  This {page.kind}
                  {pictures > 0 &&
                    ` and its ${pictures === 1 ? "picture" : `${pictures} pictures`}`}
                </li>
                <li>
                  {site.data.publicUrl
                    ? `Your front page, which will ${page.kind === "post" ? "list this post" : "have this page in its menu"}`
                    : `The front page of ${site.data.name}, with the name ${site.data.author}`}
                </li>
              </ul>
              <p className="pub-muted">
                Drafts and their pictures stay private. You can unpublish whenever you like, though
                people may have kept a copy.
              </p>
              {undescribed > 0 && (
                <p className="pub-notice">
                  {undescribed === 1
                    ? "One picture has no description, so people who can't see it won't know what it shows."
                    : `${undescribed} pictures have no description, so people who can't see them won't know what they show.`}
                </p>
              )}
              <Button
                variant="link"
                className="pub-more-details"
                disabled={publishing === "working"}
                onClick={() => {
                  setPublishing(undefined);
                  setDetails(true);
                }}
              >
                {page.kind === "post"
                  ? "Add a cover, summary, tags or another date"
                  : "Add a cover or summary, or change the address"}
              </Button>
              <div className="pub-actions pub-actions-end">
                <Button
                  variant="outline"
                  disabled={publishing === "working"}
                  onClick={() => setPublishing(undefined)}
                >
                  Not yet
                </Button>
                <Button
                  disabled={!online || publishing === "working"}
                  onClick={() => void publish()}
                >
                  {publishing === "working" ? "Publishing…" : "Publish now"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AppFrame>
  );
}
function TitleField({
  value,
  kind,
  onChange,
  onDone,
}: {
  value: string;
  kind: PageData["kind"];
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a longer title needs more lines
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    const resize = () => {
      element.style.height = "0";
      element.style.height = `${element.scrollHeight}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (element.parentElement) observer.observe(element.parentElement);
    return () => observer.disconnect();
  }, [value]);
  function key(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onDone();
  }
  return (
    <textarea
      ref={field}
      id="pub-title"
      className="pub-title"
      aria-label="Title"
      rows={1}
      maxLength={200}
      placeholder={kind === "post" ? "Post title" : "Page title"}
      value={value}
      onKeyDown={key}
      onChange={(event) => onChange(event.target.value.replace(/\s*\n\s*/g, " "))}
    />
  );
}
