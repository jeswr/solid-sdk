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
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, Ellipsis, Eye } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppFrame } from "@/shell/app-frame";
import { mayLeave, warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { pageIdOf, siteKeyOf } from "../lib/address";
import { type OpenedBody, openBody } from "../lib/body/parse";
import {
  copyOf,
  type DraftSource,
  deviceStorage,
  type EditorDraft,
  editorDraft,
  editorPage,
  followTitle,
  freshPage,
  openPageDraft,
  publishProblem,
  revisionOf,
  sameDraft,
  savable,
  UNTITLED,
  undescribedPictures,
  versionTime,
  working,
} from "../lib/editor";
import { ownPictures } from "../lib/pictures";
import { previewPages } from "../lib/preview";
import { type Autosave, createAutosave, type SaveState } from "../state/autosave";
import { usePublish } from "../state/publish-context";
import { watchOpenSite } from "../state/watch-open-site";
import { BodyEditor, type BodyEditorHandle } from "./body-editor";
import { CompareVersions } from "./compare-versions";
import { Confirm, type Question, questions } from "./confirm";
import { deletePage } from "./deleting";
import { PageDetails } from "./page-details";
import { PageHistory } from "./page-history";
import { goTo } from "./place";
import { preparePicture } from "./prepare-picture";
import { rememberPicture } from "./private-pictures";
import { copyLink, PublicLink } from "./public-link";
import { PublishWarnings } from "./publish-warnings";
import { PreviewDialog } from "./site-preview";
import { tellUnpublished } from "./site-view";

function sourceOf(page: StoredPage): DraftSource {
  return { kind: page.data.kind, revision: revisionOf(page), original: editorDraft(working(page)) };
}
/** A last resort on a full device. Plain text keeps even an incomplete address or picture. */
function downloadWriting(draft: EditorDraft) {
  const text = [
    draft.title,
    draft.summary,
    draft.keywords,
    draft.published,
    draft.slug,
    draft.image,
    draft.body,
  ].join("\n\n");
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  anchor.download = "writing.txt";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

/** Where the author's words start: this device's unsaved copy if it has one, else storage. */
function useStart(
  webId: string,
  root: string,
  url: string,
  stored: StoredPage | undefined,
  blank: PageData,
) {
  return useState(() => {
    const saved = editorDraft(stored ? working(stored) : blank);
    const device = openPageDraft(deviceStorage(), webId, root, url, saved);
    const kept = device.recovered;
    const source = stored ? sourceOf(stored) : { kind: blank.kind, revision: "", original: saved };
    const conflict = !!kept && kept.source?.revision !== source.revision;
    return {
      device,
      draft: kept?.draft ?? saved,
      dirty: kept !== undefined,
      at:
        conflict && Number.isFinite(Date.parse(kept.base))
          ? new Date(kept.base)
          : (stored ? working(stored) : blank).modified,
      // An older copy with only a clock time can still be compared by hand.
      base: conflict ? (kept.source ?? { kind: blank.kind, revision: "" }) : source,
      conflict,
    };
  })[0];
}
interface PageEditorProps {
  site: StoredSite;
  pages: readonly StoredPage[];
  url: string;
  stored: StoredPage | undefined;
  /** What to create with the first words, while nothing is stored. */
  fresh: PageData["kind"];
}
/** Opens a page once the last words written in it before are saved, so it starts from those. */
export function PageEditor(props: PageEditorProps) {
  const { workspace } = usePublish();
  const [closing, setClosing] = useState(() => workspace.closing.get(props.url));
  useEffect(() => {
    void closing?.finally(() => setClosing(undefined));
  }, [closing]);
  if (!closing) return <Editor {...props} />;
  return (
    <AppFrame app="publish" editor sidebar={null}>
      <LoadingSkeleton label="Saving your last words" preset="list" />
    </AppFrame>
  );
}
function Editor({ site, pages, url, stored, fresh }: PageEditorProps) {
  const { session, workspace, repository, snapshot } = usePublish();
  const online = useConnectionState() === "online";
  const [blank] = useState(() => freshPage(fresh, pages));
  const start = useStart(
    session.webId,
    `${session.mode}:${session.storageUrl}`,
    url,
    stored,
    blank,
  );
  const [draft, setDraft] = useState(start.draft);
  const [opened, setOpened] = useState<{ body: OpenedBody; version: number }>(() => ({
    body: openBody(start.draft.body),
    version: 0,
  }));
  const [state, setState] = useState<SaveState>("saved");
  const [onDevice, setOnDevice] = useState(true);
  const [notice, setNotice] = useState<"conflict" | "update" | undefined>(
    start.conflict ? "conflict" : undefined,
  );
  const conflict = notice !== undefined;
  const focusLoaded = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the title is mounted again with the new body
  useLayoutEffect(() => {
    if (focusLoaded.current) {
      focusLoaded.current = false;
      document.getElementById("pub-title")?.focus();
    }
  }, [opened.version]);
  const [comparing, setComparing] = useState(false);
  const [copying, setCopying] = useState(false);
  const mounted = useRef(true);
  const [details, setDetails] = useState(false);
  const [preview, setPreview] = useState<PageData[]>();
  const [history, setHistory] = useState<StoredPage>();
  const moreButton = useRef<HTMLButtonElement>(null);
  const [publishing, setPublishing] = useState<"ask" | "working" | "done">();
  const [question, setQuestion] = useState<Question>();
  const [untitled, setUntitled] = useState(false);
  const body = useRef<BodyEditorHandle>(null);

  const page = stored?.data ?? blank;
  const published = page.status === "published";
  // In a site that isn't public, publishing asks first, whatever an unfinished delete left behind.
  // Closed: made private in another app, so nobody can read it until its author says so.
  const closed = snapshot.closed.includes(site.url);
  const live = published && !!site.data.publicUrl && !closed;
  const others = pages.filter((entry) => entry.url !== url);
  const taken = others.flatMap((entry) => [
    entry.data.slug,
    ...(entry.changes ? [entry.changes.data.slug] : []),
  ]);
  const root = repository.publicUrl(site);
  const siteKey = siteKeyOf(site.url);

  // Saving runs on after this screen closes, so it reads everything it needs from here.
  const now = useRef({ draft, taken, online, conflict, base: start.base, at: start.at, epoch: 0 });
  now.current = { ...now.current, taken, online, conflict };
  const autosave = useRef<Autosave<EditorDraft>>(undefined);
  function current(): StoredPage | undefined {
    return workspace.storedPage(site.url, url);
  }
  function keepHere(value: EditorDraft) {
    const { base, at } = now.current;
    setOnDevice(start.device.keep(value, at, base));
  }
  /** The stored page when it is no longer the one these words started from: ask before saving. */
  function changedElsewhere(background = false): boolean {
    const page = current();
    if (
      (page ? revisionOf(page) : "") === now.current.base.revision &&
      workspace.getSnapshot().sites.some((item) => item.url === site.url)
    )
      return false;
    toast.dismiss("publish-failure");
    now.current.conflict = true;
    setNotice(background ? "update" : "conflict");
    return true;
  }
  useEffect(() => {
    if (online && !comparing && !history && !publishing && !question)
      return watchOpenSite(session, workspace.revisit, site.url, url);
  }, [online, session, workspace, site.url, url, comparing, history, publishing, question]);
  // Only a confirmed external read can raise this prompt. A save in this tab also changes
  // the snapshot, just before the save promise resolves and advances the editor's base.
  const reviewed = useRef(snapshot.review);
  // biome-ignore lint/correctness/useExhaustiveDependencies: compare once per external read
  useLayoutEffect(() => {
    if (reviewed.current === snapshot.review) return;
    reviewed.current = snapshot.review;
    changedElsewhere(true);
  }, [snapshot.review]);
  /** Publish, unpublish and the like change the stored page themselves, so saving waits. */
  const acting = useRef<Promise<unknown>>(undefined);
  async function act(mode: "publish" | "unpublish" | "discard", data: PageData) {
    if (now.current.conflict || changedElsewhere()) return false;
    const confirmed = mode === "publish" && !live ? (closed ? "reopen" : true) : false;
    const work = workspace.savePage(site.url, url, data, mode, confirmed, current());
    acting.current = work;
    const done = await work;
    acting.current = undefined;
    const after = current();
    if (after && done) {
      now.current.base = sourceOf(after);
      now.current.at = working(after).modified;
    }
    if (!done) changedElsewhere();
    return done;
  }
  async function save(value: EditorDraft): Promise<boolean> {
    const { epoch } = now.current;
    await acting.current;
    // Dropped on purpose while it waited.
    if (epoch !== now.current.epoch) return true;
    if (!now.current.online || now.current.conflict || changedElsewhere()) return false;
    const before = current();
    const from = before ? working(before) : blank;
    const at = versionTime(from);
    let data: PageData;
    try {
      data = savable(from, value, now.current.taken, at);
    } catch {
      return false;
    }
    const saved = await (before
      ? workspace.savePage(site.url, url, data, "draft", false, before)
      : workspace.createPage(site.url, pageIdOf(url), data).saved);
    const after = current();
    if (saved && after) {
      now.current.base = sourceOf(after);
      now.current.at = working(after).modified;
      // An address still being typed isn't stored, so this device goes on remembering it.
      if (sameDraft(now.current.draft, value) && data.slug === value.slug) {
        start.device.forget();
        setOnDevice(true);
      } else keepHere(now.current.draft);
      return true;
    }
    changedElsewhere();
    return false;
  }
  const saver = useRef(save);
  saver.current = save;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one saver for as long as the page is open
  useEffect(() => {
    const made = createAutosave<EditorDraft>((value) => saver.current(value), setState);
    mounted.current = true;
    autosave.current = made;
    if (start.dirty && !start.conflict) made.change(start.draft);
    const leaving = () => {
      if (document.visibilityState === "hidden") void made.flush();
    };
    document.addEventListener("visibilitychange", leaving);
    return () => {
      document.removeEventListener("visibilitychange", leaving);
      mounted.current = false;
      const closed = made.dispose();
      workspace.closing.set(url, closed);
      void closed.finally(() => {
        if (workspace.closing.get(url) === closed) workspace.closing.delete(url);
      });
    };
  }, []);
  useEffect(() => {
    if (online) void autosave.current?.flush();
  }, [online]);
  useEffect(() => {
    if (!onDevice) return warnBeforeLeaving();
  }, [onDevice]);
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
    toast.dismiss("publish-problem");
    if (next.title.trim()) setUntitled(false);
    now.current.draft = next;
    setDraft(next);
    keepHere(next);
    if (!now.current.conflict) autosave.current?.change(next);
  }
  /** Switch only to the saved revision the author saw. Keep the tab's words until a save succeeds. */
  function show(other: StoredPage, next = editorDraft(working(other))) {
    autosave.current?.settle();
    const epoch = now.current.epoch + 1;
    now.current = {
      ...now.current,
      draft: next,
      base: sourceOf(other),
      at: working(other).modified,
      conflict: false,
      epoch,
    };
    setComparing(false);
    setNotice(undefined);
    setDraft(next);
    setOpened((last) => ({ body: openBody(next.body), version: last.version + 1 }));
    if (sameDraft(next, editorDraft(working(other)))) {
      start.device.forget();
      setOnDevice(true);
    } else {
      keepHere(next);
      autosave.current?.change(next);
      void autosave.current?.flush();
    }
  }
  function resolve(other: StoredPage, next: EditorDraft) {
    const prior = now.current.draft;
    show(other, next);
    if (sameDraft(prior, next)) return;
    const { epoch } = now.current;
    toast.success("Your choice is in the editor.", {
      action: {
        label: "Undo",
        onClick: async () => {
          await autosave.current?.flush();
          if (
            !mounted.current ||
            epoch !== now.current.epoch ||
            !sameDraft(now.current.draft, next) ||
            now.current.conflict ||
            changedElsewhere()
          )
            return;
          const latest = current();
          if (latest) show(latest, prior);
        },
      },
    });
  }
  async function keepBoth(other?: StoredPage) {
    const mine = now.current.draft;
    let data: PageData;
    try {
      data = copyOf(savable(other ? working(other) : blank, mine, taken, new Date()), pages);
    } catch {
      toast.error("Check the page details and try again.");
      return false;
    }
    setCopying(true);
    const made = workspace.createPage(site.url, crypto.randomUUID(), data);
    const saved = await made.saved;
    if (!mounted.current) return false;
    setCopying(false);
    if (!saved) return false;
    if (mine === now.current.draft) {
      if (other) show(other);
      else {
        start.device.forget();
        goTo({ site: siteKey, page: pageIdOf(made.url) }, "replace");
        return true;
      }
    } else setComparing(false);
    toast.success(`Saved “${data.title}” as a separate draft.`, {
      action: {
        label: "Open",
        onClick: () => {
          if (mounted.current && mayLeave()) goTo({ site: siteKey, page: pageIdOf(made.url) });
        },
      },
    });
    return true;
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
  const upToDate = live && !stored?.changes && state === "saved" && !conflict;
  function askToPublish() {
    if (!draft.title.trim()) {
      setUntitled(true);
      document.getElementById("pub-title")?.focus();
      return;
    }
    if (problem) {
      toast.error(problem, { id: "publish-problem" });
      setDetails(true);
      return;
    }
    if (live) void publish();
    else setPublishing("ask");
  }
  async function publish() {
    const first = !live;
    if (first) setPublishing("working");
    const saved = await autosave.current?.flush();
    const latest = current();
    const failed = () => setPublishing(undefined);
    if (!saved || !latest || changedElsewhere()) return failed();
    const from = working(latest);
    const data = {
      ...editorPage(from, now.current.draft, versionTime(from)),
      // Private edits don't know where the page has been moved to since.
      position: latest.data.position,
    };
    if (!(await act("publish", data))) return failed();
    const stored = current() as StoredPage;
    // The day it was published is filled in now, unless the author has typed since.
    if (!now.current.draft.published) {
      now.current.draft = { ...now.current.draft, published: editorDraft(stored.data).published };
      setDraft(now.current.draft);
    }
    if (!first)
      toast.success("Your page is up to date.", {
        ...(session.mode === "demo"
          ? {}
          : {
              action: {
                label: "View",
                onClick: () => window.open(address(stored.data), "_blank", "noopener"),
              },
            }),
      });
    else setPublishing("done");
  }
  async function openHistory() {
    const saved = await autosave.current?.flush();
    const latest = current();
    if (
      !saved ||
      !latest ||
      changedElsewhere() ||
      working(latest).slug !== now.current.draft.slug
    ) {
      toast.error("Save the current draft before opening version history.");
      return;
    }
    setHistory(latest);
  }
  async function restoreVersion(version: PageData) {
    const latest = current();
    if (
      !online ||
      !history ||
      !latest ||
      changedElsewhere() ||
      latest.etag !== history.etag ||
      latest.changes?.etag !== history.changes?.etag
    )
      return false;
    // Bring back the writing and pictures. The public address, publication
    // date, kind of page and place in the menu stay as the author left them.
    const from = working(latest);
    const { image: _image, keywords: _keywords, ...currentPage } = from;
    const { title, body, summary, image, keywords } = version;
    const saved = await workspace.savePage(
      site.url,
      url,
      {
        ...currentPage,
        title,
        body,
        summary,
        ...(image !== undefined && { image }),
        ...(keywords !== undefined && { keywords }),
        status: "draft",
        modified: versionTime(from),
      },
      "draft",
      false,
      latest,
    );
    const after = current();
    if (!saved || !after) {
      changedElsewhere();
      return false;
    }
    show(after);
    setHistory(undefined);
    toast.success("Restored as a draft", {
      description: "Your previous version is in version history.",
    });
    return true;
  }
  /** The page as it is written now, on the site as it is. */
  function openPreview() {
    const words = { ...draft, title: draft.title || UNTITLED[page.kind] };
    setPreview(previewPages(pages, { url, data: savable(page, words, taken, new Date()) }));
  }
  const address = (data: PageData) => pageUrl({ ...site.data, publicUrl: root }, data);
  /** Whether the page is being taken down: it is no draft until nobody can open it. */
  const [leaving, setLeaving] = useState(false);
  async function unpublish() {
    if (!(await autosave.current?.flush())) return;
    setLeaving(true);
    await tellUnpublished(act("unpublish", page));
    setLeaving(false);
  }
  async function discard() {
    if (state === "saving" && !(await autosave.current?.flush())) return;
    if (!(await act("discard", page))) return;
    const latest = current();
    if (latest) show(latest);
    toast.success("Your changes were dropped.");
  }
  async function remove() {
    // The last words go to Trash with the page. Without them nothing is deleted, unless another
    // version was saved elsewhere: then this device keeps its own for when the page comes back.
    const saved = await autosave.current?.flush();
    if (!saved || now.current.conflict || changedElsewhere()) return;
    const last = current();
    goTo({ site: siteKey }, "replace");
    if (last) await deletePage(workspace, site.url, last);
  }

  const newer =
    notice === "update" &&
    stored &&
    state === "saved" &&
    now.current.base.original &&
    sameDraft(draft, now.current.base.original);
  const status = newer
    ? "New version"
    : conflict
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
  /** Whether publishing this makes it what the site opens with. */
  const opensSite =
    page.kind === "page" &&
    homePage([
      ...others.flatMap((entry) => (site.data.publicUrl ? [entry.data] : [])),
      { ...page, status: "published" },
    ])?.slug === page.slug;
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
            onClick={() => {
              const back = () => goTo({ site: siteKey });
              if (onDevice) back();
              else
                setQuestion({
                  title: "Leave without saving?",
                  body: "This device couldn't keep your last changes. Stay here and try saving again to keep them.",
                  action: "Leave without saving",
                  run: back,
                });
            }}
          >
            <ArrowLeft className="suite-rtl-mirror" size={18} aria-hidden="true" />
          </IconButton>
          <span className="pub-status" data-state={published || leaving ? "published" : "draft"}>
            {leaving
              ? "Unpublishing…"
              : published && closed
                ? "Published, but the site is closed"
                : published
                  ? upToDate
                    ? "Published"
                    : "Unpublished changes"
                  : "Draft"}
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
          <IconButton
            variant="ghost"
            label="Preview"
            className="pub-preview-open"
            onClick={() => openPreview()}
          >
            <Eye size={18} aria-hidden="true" />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton ref={moreButton} variant="ghost" label="More">
                <Ellipsis size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => openPreview()}>Preview</DropdownMenuItem>
              <DropdownMenuItem
                disabled={!online || conflict || !exists}
                onSelect={() => void openHistory()}
              >
                Version history
              </DropdownMenuItem>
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
                    disabled={!online || conflict || upToDate}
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
                    disabled={!online || conflict}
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
                disabled={!online || conflict}
                onSelect={() => void remove()}
              >
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button disabled={!online || conflict || upToDate} onClick={askToPublish}>
            {live ? "Update" : "Publish"}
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
        <PublishWarnings />
        {conflict && !stored && (
          <div className="pub-conflict" role="alert">
            <p>The original page is no longer here. You can still keep your writing.</p>
            <div className="pub-actions">
              {snapshot.sites.some((entry) => entry.url === site.url) && (
                <Button size="sm" disabled={!online || copying} onClick={() => void keepBoth()}>
                  {copying ? "Saving a copy…" : "Save as a new draft"}
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => downloadWriting(draft)}>
                Download writing
              </Button>
            </div>
          </div>
        )}
        {newer && stored && (
          <div className="pub-conflict pub-newer" role="status">
            <p>A newer version is ready. Keep writing here or load the changes.</p>
            <div className="pub-actions">
              <Button
                size="sm"
                variant="outline"
                id="pub-compare-open"
                onClick={() => setComparing(true)}
              >
                Compare versions
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  focusLoaded.current = true;
                  resolve(stored, editorDraft(working(stored)));
                }}
              >
                Load changes
              </Button>
            </div>
          </div>
        )}
        {conflict && stored && !newer && (
          <div className="pub-conflict" role="alert">
            <p>
              This page changed in another tab or on another device. Compare the edits before
              saving.
              {!onDevice && " This device can't keep a copy, so leave this tab open."}
            </p>
            <div className="pub-actions">
              <Button size="sm" id="pub-compare-open" onClick={() => setComparing(true)}>
                Compare versions
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!online}
                onClick={() => resolve(stored, draft)}
              >
                Keep this version
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => resolve(stored, editorDraft(working(stored)))}
              >
                Use the other version
              </Button>
            </div>
          </div>
        )}
        {!conflict && (!online || state === "failed" || !onDevice) && (
          <div className="pub-conflict" role="status">
            <p>
              {online
                ? state === "failed"
                  ? "Your last changes couldn't be saved. "
                  : ""
                : "You're offline. "}
              {onDevice
                ? online
                  ? "They are kept on this device."
                  : "Your writing is kept on this device until you reconnect."
                : "This device can't keep a copy, so leave this tab open."}
            </p>
            {!onDevice && (
              <Button size="sm" variant="outline" onClick={() => downloadWriting(draft)}>
                Download writing
              </Button>
            )}
            {online && state === "failed" && (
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
            <>
              <TitleField
                value={draft.title}
                kind={page.kind}
                missing={untitled}
                onChange={(title) => change({ title })}
                onDone={() => body.current?.focus()}
              />
              {untitled && (
                <p id="pub-title-missing" className="pub-error" role="alert">
                  Give it a title first.
                </p>
              )}
            </>
          }
        />
      </div>
      <Confirm question={question} close={() => setQuestion(undefined)} />
      {comparing && stored && (
        <CompareVersions
          key={revisionOf(stored)}
          original={now.current.base.original}
          mine={draft}
          other={editorDraft(working(stored))}
          online={online}
          close={() => setComparing(false)}
          save={(next) => resolve(stored, next)}
          copy={() => keepBoth(stored)}
        />
      )}
      {history && (
        <PageHistory
          site={site}
          page={history}
          close={() => setHistory(undefined)}
          returnFocus={() => moreButton.current?.focus()}
          restore={restoreVersion}
        />
      )}
      <PreviewDialog
        open={preview !== undefined}
        onClose={() => setPreview(undefined)}
        siteUrl={site.url}
        publicUrl={root}
        site={{ ...site.data, look: site.look?.data }}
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
                  {opensSite
                    ? `The front page of ${site.data.name}, which will be this page until you publish a post, with the name ${site.data.author}`
                    : site.data.publicUrl
                      ? `Your front page, which will ${page.kind === "post" ? "list this post" : "have this page in its menu"}`
                      : `The front page of ${site.data.name}, with the name ${site.data.author}`}
                </li>
              </ul>
              {closed && (
                <p className="pub-notice">
                  {site.data.publicUrl
                    ? "This site was made private outside Publish. "
                    : "Nobody else can read this site now. "}
                  Publishing opens it again, with every page that was on it.
                </p>
              )}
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
  missing,
  onChange,
  onDone,
}: {
  value: string;
  kind: PageData["kind"];
  missing: boolean;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  // A new page is ready to write in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page opens
  useEffect(() => {
    if (!value) field.current?.focus();
  }, []);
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
      aria-invalid={missing || undefined}
      aria-describedby={missing ? "pub-title-missing" : undefined}
      rows={1}
      maxLength={200}
      placeholder={kind === "post" ? "Post title" : "Page title"}
      value={value}
      onKeyDown={key}
      onChange={(event) => onChange(event.target.value.replace(/\s*\n\s*/g, " "))}
    />
  );
}
