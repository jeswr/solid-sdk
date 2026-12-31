// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import {
  erasedAfter,
  type LookData,
  type PageData,
  PublicationError,
  type PublishRepository,
  SiteClosedError,
  type SiteData,
  type StoredPage,
  type StoredSite,
} from "@jeswr/solid-publish";
import { StorageError } from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";
import { revisionOf, savedDraft } from "../lib/editor";

/** Each site's pages are themselves read a dozen at a time. */
const SITE_CONCURRENCY = 4;

export interface PublishData {
  sites: StoredSite[];
  pages: Record<string, StoredPage[]>;
  invalid: { url: string }[];
  /** Deleted, and kept until its time is up or it is brought back. The last one deleted first. */
  trash: { sites: StoredSite[]; pages: Record<string, StoredPage[]> };
}
/** The way back from a delete, straight after it: everything as it was. */
export type Undo = () => Promise<boolean>;
export interface PublishSnapshot extends PublishData {
  status: "loading" | "ready" | "error";
  /** Advances only on a read from another tab or device, never an optimistic change. */
  review: number;
  pending: number;
  error: string | null;
  /** Public sites whose readers do not yet see everything that is saved. */
  outdated: readonly string[];
  /**
   * Sites with published pages that readers can't open: closed in another app, or just out of the
   * trash.
   */
  closed: readonly string[];
}
type Change = (data: PublishData) => PublishData;
export const CHANGED_ELSEWHERE = "This was changed in another tab or on another device.";
const NOT_IN_TRASH = "This isn't in Trash any more. Reload to see where it is.";
/** Shown instead of a failure from an account that is no longer signed in: it names no pod URLs. */
export const STALE_ACCOUNT_FAILURE =
  "A Publish change from an account that is no longer signed in didn't finish saving. Switch back to that account and reload to check it.";
/**
 * `isCurrent` reports whether this workspace's account is still the signed-in one. Failures
 * from a write that started or ended under another account never show that account's details.
 */
export function createPublishWorkspace(
  repository: PublishRepository,
  root: string,
  failure: (message: string) => void,
  isCurrent: () => boolean = () => true,
) {
  let baseline: PublishData = {
    sites: [],
    pages: {},
    invalid: [],
    trash: { sites: [], pages: {} },
  };
  let pending: { id: number; preview: Change }[] = [];
  let snapshot: PublishSnapshot = {
    ...baseline,
    status: "loading",
    review: 0,
    pending: 0,
    error: null,
    outdated: [],
    closed: [],
  };
  // The public files say themselves whether they are up to date (`repository.isCurrent`), so this
  // needs no memory: whatever a closed tab left unfinished is found when Publish next opens.
  const outdated = new Set<string>();
  const closed = new Set<string>();
  const refreshing = new Set<string>();
  // The settings form keeps its own starting record. Only its own successful first
  // write may advance the version it is allowed to edit while the dialog stays open.
  const partialLooks = new WeakMap<StoredSite, StoredSite>();
  let uploads = 0;
  let generation = 0;
  let reviewing = 0;
  let review = 0;
  let checking = 0;
  let nextId = 0;
  let active = true;
  let queue = Promise.resolve();
  const listeners = new Set<() => void>();
  function emit(status = snapshot.status, error = snapshot.error) {
    if (!active) return;
    const visible = pending.reduce((value, change) => change.preview(value), baseline);
    snapshot = {
      ...visible,
      status,
      review,
      pending: pending.length,
      error,
      outdated: [...outdated],
      closed: [...closed],
    };
    for (const listener of listeners) listener();
  }
  const site = (url: string) => {
    const found = baseline.sites.find((entry) => entry.url === url);
    if (!found) throw new PublicationError("This site has not been saved. Reload and try again.");
    return found;
  };
  const storedPage = (siteUrl: string, url: string) =>
    baseline.pages[siteUrl]?.find((entry) => entry.url === url);
  const page = (siteUrl: string, url: string) => {
    const found = storedPage(siteUrl, url);
    if (!found) throw new PublicationError("This page has not been saved. Reload and try again.");
    return found;
  };
  const trashedSite = (url: string) => {
    const found = baseline.trash.sites.find((entry) => entry.url === url);
    if (!found) throw new PublicationError(NOT_IN_TRASH);
    return found;
  };
  const trashedPage = (siteUrl: string, url: string) => {
    const found = baseline.trash.pages[siteUrl]?.find((entry) => entry.url === url);
    if (!found) throw new PublicationError(NOT_IN_TRASH);
    return found;
  };
  const replaceSite = (data: PublishData, value: StoredSite): PublishData => ({
    ...data,
    sites: [...data.sites.filter((s) => s.url !== value.url), value],
  });
  const replacePage = (data: PublishData, siteUrl: string, value: StoredPage): PublishData => ({
    ...data,
    pages: {
      ...data.pages,
      [siteUrl]: [...(data.pages[siteUrl] ?? []).filter((p) => p.url !== value.url), value].sort(
        (a, b) => a.data.position - b.data.position,
      ),
    },
  });
  async function load() {
    active = true;
    if (pending.length) return;
    const version = ++generation;
    try {
      const listed = await repository.listSites();
      const sites = listed.items;
      const invalid = [...listed.invalid];
      const pages: PublishData["pages"] = {};
      const trash: PublishData["trash"] = { sites: listed.trash, pages: {} };
      const listings = await mapConcurrent(
        sites,
        async (value) => ({ url: value.url, listing: await repository.listPages(value) }),
        SITE_CONCURRENCY,
      );
      for (const { url, listing } of listings) {
        pages[url] = listing.items;
        trash.pages[url] = listing.trash;
        invalid.push(...listing.invalid);
      }
      if (!active || version !== generation || pending.length) return;
      baseline = { sites, pages, invalid, trash };
      outdated.clear();
      // Out of the trash, or half way through a publish or a delete: only the files can say.
      for (const { url, data } of sites) if (!data.publicUrl) await lookAgain(url);
      if (!active) return;
      emit("ready", null);
      void catchUp();
      emptyTrash();
    } catch (error) {
      if (active && version === generation)
        emit(
          baseline.sites.length ? "ready" : "error",
          error instanceof PublicationError
            ? error.message
            : "Couldn't open Publish. Check your connection and try again.",
        );
    }
  }
  /** Whether readers are shut out of what this site has published. */
  async function isShut(siteUrl: string): Promise<boolean> {
    const published = baseline.pages[siteUrl]?.some((page) => page.data.status === "published");
    if (!published) return false;
    const value = site(siteUrl);
    return value.data.publicUrl ? repository.isClosed(value) : repository.isDown(value);
  }
  function setShut(siteUrl: string, shut: boolean) {
    if (shut) closed.add(siteUrl);
    else closed.delete(siteUrl);
  }
  /** Another app may have closed the site, or opened it, since this was last asked. */
  async function lookAgain(siteUrl: string) {
    await isShut(siteUrl).then(
      (shut) => setShut(siteUrl, shut),
      () => {},
    );
  }
  /** Finish what an interrupted update left, and bring sites made by an older Publish up to date. */
  async function catchUp(accessOnly = false) {
    if (!active) return;
    const check = ++checking;
    const version = generation;
    for (const { url } of baseline.sites) {
      const value = baseline.sites.find((entry) => entry.url === url);
      if (!value?.data.publicUrl) continue;
      const items = baseline.pages[url] as StoredPage[];
      const invalid = baseline.invalid.filter((entry) =>
        entry.url.startsWith(new URL("./", url).href),
      );
      let current = true;
      let shut = false;
      try {
        shut = await isShut(url);
        current = shut || accessOnly || (await repository.isCurrent(value, { items, invalid }));
      } catch {
        // The public site can't be read now. It is checked again the next time Publish opens.
        continue;
      }
      if (!active || check !== checking || (accessOnly && version !== generation)) return;
      if (shut !== closed.has(url)) {
        setShut(url, shut);
        emit();
      }
      if (!current && baseline.sites.some((entry) => entry.url === url)) void refresh(url);
    }
  }
  /**
   * After a failed write, take what storage really holds: the write may have half happened, or
   * another tab or device may have got there first.
   */
  async function reread(siteUrl: string) {
    try {
      const { items: sites, invalid, trash } = await repository.listSites();
      const named = (entry: { url: string }) => entry.url === siteUrl;
      const found = sites.find(named);
      if (!found && invalid.some(named)) return;
      const kept = found ? baseline : withoutSite(siteUrl)(baseline);
      baseline = { ...kept, trash: { ...kept.trash, sites: trash } };
      if (!found) return;
      baseline = replaceSite(baseline, found);
      await rereadPages(siteUrl);
      await lookAgain(siteUrl);
    } catch {
      // Storage can't be reached at all, so what was last read still stands.
    }
  }
  async function rereadPages(siteUrl: string) {
    const { items, trash } = await repository.listPages(site(siteUrl));
    baseline = {
      ...baseline,
      pages: { ...baseline.pages, [siteUrl]: items },
      trash: { ...baseline.trash, pages: { ...baseline.trash.pages, [siteUrl]: trash } },
    };
  }
  /** Bring the public files up to date after the writes already queued. */
  function refresh(siteUrl: string, reopen = false): Promise<boolean> {
    outdated.add(siteUrl);
    if (refreshing.has(siteUrl) && !reopen) return Promise.resolve(true);
    refreshing.add(siteUrl);
    return mutate(
      (value) => value,
      async () => {
        refreshing.delete(siteUrl);
        const current = site(siteUrl);
        if (current.data.publicUrl || reopen) {
          try {
            baseline = replaceSite(baseline, await repository.refreshPublic(current, reopen));
          } catch (error) {
            // Some of it may be open to readers now.
            if (reopen) await reread(siteUrl);
            throw error;
          }
          // It also finishes an unpublish that stopped, which makes that page a draft.
          await rereadPages(siteUrl).catch(() => {});
          if (reopen) setShut(siteUrl, false);
          await lookAgain(siteUrl);
        }
        outdated.delete(siteUrl);
      },
    );
  }
  const navigation = typeof window === "undefined" ? undefined : window;
  function beforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = "";
  }
  /** Ask before the tab closes while anything is on its way. */
  function guardNavigation() {
    if (pending.length || uploads) navigation?.addEventListener("beforeunload", beforeUnload);
    else navigation?.removeEventListener("beforeunload", beforeUnload);
  }
  /** `quiet`: nobody asked for it, so nobody is told when it fails. */
  function mutate(preview: Change, persist: () => Promise<void>, quiet = false): Promise<boolean> {
    const id = ++nextId;
    const owned = isCurrent();
    ++generation;
    pending = [...pending, { id, preview }];
    guardNavigation();
    emit("ready", null);
    const task = queue.then(async () => {
      try {
        await persist();
        return true;
      } catch (error) {
        if (quiet) return false;
        const message = !(owned && isCurrent())
          ? STALE_ACCOUNT_FAILURE
          : error instanceof PublicationError || error instanceof TypeError
            ? error.message
            : error instanceof StorageError && error.code === "precondition-failed"
              ? CHANGED_ELSEWHERE
              : "Couldn't save this change. Check your connection and try again.";
        // The provider supplies the shell's global toast, which survives route unmount.
        failure(message);
        if (active) snapshot = { ...snapshot, error: message };
        return false;
      } finally {
        pending = pending.filter((item) => item.id !== id);
        guardNavigation();
        emit();
      }
    });
    queue = task.then(() => {});
    return task;
  }
  const omit = <T>(all: Record<string, T>, key: string) =>
    Object.fromEntries(Object.entries(all).filter(([url]) => url !== key));
  /** Neither in use nor in the trash. */
  const withoutSite =
    (siteUrl: string): Change =>
    (value) => ({
      ...value,
      sites: value.sites.filter((s) => s.url !== siteUrl),
      pages: omit(value.pages, siteUrl),
      trash: {
        sites: value.trash.sites.filter((s) => s.url !== siteUrl),
        pages: omit(value.trash.pages, siteUrl),
      },
    });
  const withoutPage =
    (siteUrl: string, url: string): Change =>
    (value) => {
      const less = (all: Record<string, StoredPage[]>) => ({
        ...all,
        [siteUrl]: (all[siteUrl] ?? []).filter((p) => p.url !== url),
      });
      return {
        ...value,
        pages: less(value.pages),
        trash: { ...value.trash, pages: less(value.trash.pages) },
      };
    };
  /**
   * A change that takes something out of sight until it is where it belongs. When it fails, what
   * storage holds is shown instead.
   */
  function move(preview: Change, siteUrl: string, work: () => Promise<Change>, quiet = false) {
    return mutate(
      preview,
      async () => {
        try {
          const placed = await work();
          baseline = placed(preview(baseline));
        } catch (error) {
          await reread(siteUrl);
          throw error;
        }
      },
      quiet,
    );
  }
  const intoTrash = (value: PublishData, siteUrl: string, page: StoredPage): PublishData => ({
    ...value,
    trash: {
      ...value.trash,
      pages: {
        ...value.trash.pages,
        [siteUrl]: [page, ...(value.trash.pages[siteUrl] as StoredPage[])],
      },
    },
  });
  function sameSite(a: StoredSite, b: StoredSite) {
    return (
      a.etag === b.etag && a.look?.etag === b.look?.etag && (a.look === null) === (b.look === null)
    );
  }
  /** Follow another writer without triggering any of the repair or deletion work done on load.
   * Stage a complete read. Never place an older answer over a later read, save or account. */
  async function revisit(
    siteUrl: string,
    pageUrl?: string,
    pageOnly = false,
    signal?: AbortSignal,
  ) {
    const open = baseline.sites.find((item) => item.url === siteUrl);
    if (!active || !open || pending.length) return;
    const version = generation;
    const visit = ++reviewing;
    let next = baseline;
    try {
      const latest = pageOnly ? open : await repository.latestSite(open);
      if (!latest || latest.data.deleted) {
        next = withoutSite(siteUrl)(next);
        if (latest) next.trash.sites.unshift(latest);
      } else {
        if (!sameSite(open, latest)) next = replaceSite(next, latest);
        if (pageUrl) {
          const before = storedPage(siteUrl, pageUrl);
          if (before) {
            const now = await repository.latestPage(latest, before);
            if (!now || now.data.deleted) {
              next = withoutPage(siteUrl, pageUrl)(next);
              if (now) next = intoTrash(next, siteUrl, now);
            } else if (revisionOf(now) !== revisionOf(before))
              next = replacePage(next, siteUrl, now);
          }
        } else {
          const { items, trash, invalid } = await repository.listPages(latest);
          const folder = new URL("pages/", siteUrl).href;
          next = {
            ...next,
            pages: { ...next.pages, [siteUrl]: items },
            trash: { ...next.trash, pages: { ...next.trash.pages, [siteUrl]: trash } },
            invalid: [...next.invalid.filter(({ url }) => !url.startsWith(folder)), ...invalid],
          };
        }
      }
    } catch {
      // Keep the last confirmed version. A failed read is never evidence of deletion.
      return;
    }
    if (
      version !== generation ||
      visit !== reviewing ||
      signal?.aborted ||
      !isCurrent() ||
      next === baseline
    )
      return;
    baseline = next;
    ++review;
    emit();
  }
  function erasePage(siteUrl: string, url: string, timeUp = false) {
    const without = withoutPage(siteUrl, url);
    return move(
      timeUp ? (value) => value : without,
      siteUrl,
      async () => {
        let gone = trashedPage(siteUrl, url);
        if (timeUp) {
          const checked = await repository.expired(gone);
          gone = checked.record;
          if (!checked.over) return (value) => intoTrash(without(value), siteUrl, gone);
        }
        const saved = await repository.deletePage(site(siteUrl), gone);
        return (value) => without(replaceSite(value, saved));
      },
      timeUp,
    );
  }
  function eraseSite(url: string, timeUp = false) {
    const without = withoutSite(url);
    return move(
      timeUp ? (value) => value : without,
      url,
      async () => {
        let gone = trashedSite(url);
        if (timeUp) {
          const checked = await repository.expired(gone);
          gone = checked.record;
          if (!checked.over)
            return (value) => ({
              ...value,
              trash: {
                ...value.trash,
                sites: value.trash.sites.map((entry) => (entry.url === url ? gone : entry)),
              },
            });
        }
        await repository.deleteSite(gone);
        return without;
      },
      timeUp,
    );
  }
  function bringSite(url: string, work: (site: StoredSite) => Promise<StoredSite>) {
    return move(withoutSite(url), url, async () => {
      const back = await work(trashedSite(url));
      const { items, trash } = await repository.listPages(back);
      baseline = {
        ...replaceSite(withoutSite(url)(baseline), back),
        pages: { ...baseline.pages, [url]: items },
        trash: {
          sites: baseline.trash.sites.filter((entry) => entry.url !== url),
          pages: { ...baseline.trash.pages, [url]: trash },
        },
      };
      await lookAgain(url);
      const placed = baseline;
      return () => placed;
    });
  }
  /** This device's clock only says when to ask: the storage's own decides. */
  function emptyTrash() {
    const due = ({ data }: StoredSite | StoredPage) =>
      Date.now() >= Number(erasedAfter(data.deleted as Date));
    for (const { url } of baseline.trash.sites.filter(due)) void eraseSite(url, true);
    for (const [siteUrl, pages] of Object.entries(baseline.trash.pages))
      for (const { url } of pages.filter(due)) void erasePage(siteUrl, url, true);
  }
  return {
    /** Editors that have closed with a save on its way, by page. */
    closing: new Map<string, Promise<unknown>>(),
    /** Confirmed data, including for a save that finished after the route closed. */
    storedPage,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    revisit,
    /** Only recheck the audience. No source reload, publication or interruption to a draft. */
    checkAccess: () => catchUp(true),
    dispose() {
      active = false;
      ++generation;
      listeners.clear();
    },
    createSite(key: string, data: SiteData) {
      let url = new URL(`publish/${key}/site.ttl`, root).href;
      const optimistic: StoredSite = { url, etag: "", data };
      return {
        // Storage can allocate a different folder for a reused site name.
        get url() {
          return url;
        },
        saved: mutate(
          (value) => replaceSite(value, optimistic),
          async () => {
            const created = await repository.createSite(key, data);
            url = created.url;
            baseline = replaceSite(baseline, created);
          },
        ),
      };
    },
    createPage(siteUrl: string, id: string, data: PageData) {
      const url = new URL(`pages/${id}.ttl`, siteUrl).href;
      const optimistic: StoredPage = { url, etag: "", data };
      return {
        url,
        saved: mutate(
          (value) => replacePage(value, siteUrl, optimistic),
          async () => {
            const current = site(siteUrl);
            try {
              baseline = replacePage(
                baseline,
                siteUrl,
                await repository.createPage(current, id, data),
              );
            } catch (error) {
              await reread(siteUrl);
              const found = storedPage(siteUrl, url);
              if (!found || !savedDraft(found, data)) throw error;
            }
          },
        ),
      };
    },
    /** Keep a picture privately with the site. Saves already queued are not held up by it. */
    async addPicture(siteUrl: string, picture: Blob): Promise<string> {
      uploads++;
      guardNavigation();
      try {
        // The site itself may still be on its way.
        await queue;
        return await repository.addPicture(site(siteUrl), picture);
      } finally {
        uploads--;
        guardNavigation();
      }
    },
    /**
     * `draft` saves privately: a published page keeps its public copy, and the new words beside
     * it until `publish`. `discard` drops those words again.
     */
    savePage(
      siteUrl: string,
      url: string,
      data: PageData,
      mode: "draft" | "publish" | "unpublish" | "discard",
      confirmed: boolean | "reopen" = false,
      /** Keep the editor's precondition even if an earlier queued write had to reread the site. */
      expected?: StoredPage,
    ) {
      return mutate(
        (value) => {
          const original = value.pages[siteUrl]?.find((p) => p.url === url);
          if (!original) return value;
          const { changes, ...page } = original;
          if (mode === "publish")
            return replacePage(value, siteUrl, { ...page, data: { ...data, status: "published" } });
          if (mode === "discard") return replacePage(value, siteUrl, page);
          if (mode === "unpublish")
            return replacePage(value, siteUrl, {
              ...page,
              data: { ...(changes?.data ?? page.data), status: "draft" },
            });
          return replacePage(
            value,
            siteUrl,
            page.data.status === "published"
              ? { ...page, changes: { url: "", etag: "", data } }
              : { ...page, data },
          );
        },
        async () => {
          try {
            const currentSite = site(siteUrl);
            const currentPage = page(siteUrl, url);
            if (expected && revisionOf(expected) !== revisionOf(currentPage))
              throw new PublicationError(CHANGED_ELSEWHERE);
            const store = (saved: StoredPage) => {
              baseline = replacePage(baseline, siteUrl, saved);
            };
            if (mode === "discard")
              store(await repository.discardChanges(currentSite, currentPage));
            else if (mode === "draft")
              store(
                currentPage.data.status === "published"
                  ? await repository.saveChanges(currentSite, currentPage, data)
                  : await repository.savePage(currentSite, currentPage, {
                      ...data,
                      status: "draft",
                    }),
              );
            else {
              const result =
                mode === "publish"
                  ? await repository.publish(currentSite, currentPage, data, confirmed)
                  : await repository.unpublish(currentSite, currentPage);
              baseline = replaceSite(baseline, result.site);
              store(result.page);
              // In a site that wasn't public, any other page marked as published became a draft.
              if (
                !currentSite.data.publicUrl &&
                baseline.pages[siteUrl]?.some(
                  (other) => other.url !== url && other.data.status === "published",
                )
              )
                outdated.add(siteUrl);
              // Publishing and unpublishing rebuild the public copy from the saved settings, and
              // finish another page's unpublish if that stopped.
              if (outdated.delete(siteUrl)) await rereadPages(siteUrl).catch(() => {});
              await lookAgain(siteUrl);
            }
          } catch (error) {
            // Nothing was written, and the author has to decide whether readers may come back.
            if (error instanceof SiteClosedError) {
              closed.add(siteUrl);
              throw error;
            }
            if (mode !== "draft") outdated.add(siteUrl);
            await reread(siteUrl);
            const found = storedPage(siteUrl, url);
            if (mode === "draft" && expected && found && savedDraft(found, data)) return;
            throw error;
          }
        },
      );
    },
    /** Off the public site and into the trash. Answers with the way back, once it is there. */
    async trashPage(
      siteUrl: string,
      url: string,
      expected?: StoredPage,
    ): Promise<Undo | undefined> {
      let undo: Undo | undefined;
      const without = withoutPage(siteUrl, url);
      await move(without, siteUrl, async () => {
        const current = page(siteUrl, url);
        if (expected && revisionOf(current) !== revisionOf(expected))
          throw new PublicationError(CHANGED_ELSEWHERE);
        const published = current.data.status === "published";
        const behind = outdated.has(siteUrl);
        // Until it is done, readers may still see something of it.
        if (published) outdated.add(siteUrl);
        const gone = await repository.trashPage(site(siteUrl), current);
        if (published) outdated.delete(siteUrl);
        // It also finishes another page's unpublish if that stopped.
        if (published && behind) await rereadPages(siteUrl).catch(() => {});
        undo = () =>
          move(without, siteUrl, async () => {
            if (trashedPage(siteUrl, url).etag !== gone.page.etag)
              throw new PublicationError(CHANGED_ELSEWHERE);
            if (published) outdated.add(siteUrl);
            const back = await repository.undoTrashPage(site(siteUrl), gone.page, gone.was);
            if (published) outdated.delete(siteUrl);
            return (value) => replacePage(replaceSite(value, back.site), siteUrl, back.page);
          });
        return (value) => intoTrash(replaceSite(value, gone.site), siteUrl, gone.page);
      });
      return undo;
    },
    /** Out of the trash, as a private draft. */
    restorePage: (siteUrl: string, url: string) =>
      move(withoutPage(siteUrl, url), siteUrl, async () => {
        const back = await repository.restorePage(site(siteUrl), trashedPage(siteUrl, url));
        return (value) => replacePage(value, siteUrl, back);
      }),
    /** For good. */
    erasePage: (siteUrl: string, url: string) => erasePage(siteUrl, url),
    /** Take the whole site down and into the trash. Answers with the way back, once it is there. */
    async trashSite(url: string, expected?: StoredSite): Promise<Undo | undefined> {
      let undo: Undo | undefined;
      const without = withoutSite(url);
      await move(without, url, async () => {
        const before = site(url);
        if (expected && !sameSite(before, expected)) throw new PublicationError(CHANGED_ELSEWHERE);
        const { site: gone, open } = await repository.trashSite(before);
        setShut(url, false);
        outdated.delete(url);
        undo = () =>
          bringSite(url, (value) => {
            if (value.etag !== gone.etag) throw new PublicationError(CHANGED_ELSEWHERE);
            return repository.undoTrashSite(gone, open);
          });
        return (value) => ({
          ...value,
          trash: { ...value.trash, sites: [gone, ...value.trash.sites] },
        });
      });
      return undo;
    },
    /** Out of the trash. Nobody else can open it until its author makes it public again. */
    restoreSite: (url: string) => bringSite(url, repository.restoreSite),
    /** For good, with everything in it. */
    eraseSite: (url: string) => eraseSite(url),
    settings(url: string, data: SiteData, edit?: { from: StoredSite; look?: LookData }) {
      return mutate(
        (value) => {
          const current = value.sites.find((s) => s.url === url);
          if (!current) return value;
          const settings = { ...data };
          // Publication belongs to the confirmed site, even when this form predates it.
          if (current.data.publicUrl) settings.publicUrl = current.data.publicUrl;
          else delete settings.publicUrl;
          const next = { ...current, data: settings };
          if (edit?.look)
            next.look = {
              data: edit.look,
              url: new URL("look.ttl", url).href,
              etag: current.look?.etag ?? "",
            };
          return replaceSite(value, next);
        },
        async () => {
          let saved = site(url);
          if (edit && saved.etag !== edit.from.etag) throw new PublicationError(CHANGED_ELSEWHERE);
          if (edit?.look) {
            saved = await repository.saveLook(partialLooks.get(edit.from) ?? edit.from, edit.look);
            partialLooks.set(edit.from, saved);
            baseline = replaceSite(baseline, saved);
          }
          const keys = ["name", "description", "author", "theme", "inLanguage"] as const;
          if (!edit || keys.some((key) => saved.data[key] !== data[key])) {
            saved = await repository.saveSite(saved, data);
            baseline = replaceSite(baseline, saved);
          }
          if (edit) partialLooks.delete(edit.from);
          if (saved.data.publicUrl) void refresh(url);
        },
      );
    },
    reorder(siteUrl: string, ordered: readonly string[]) {
      const pageUrls = new Set(
        (snapshot.pages[siteUrl] ?? []).filter((p) => p.data.kind === "page").map((p) => p.url),
      );
      const pageOrder = ordered.filter((url) => pageUrls.has(url));
      const positions = new Map(pageOrder.map((url, position) => [url, position]));
      const apply: Change = (value) => ({
        ...value,
        pages: {
          ...value.pages,
          [siteUrl]: (value.pages[siteUrl] ?? [])
            .map((entry) => ({
              ...entry,
              data: { ...entry.data, position: positions.get(entry.url) ?? entry.data.position },
            }))
            .sort((a, b) => a.data.position - b.data.position),
        },
      });
      return mutate(apply, async () => {
        const target = site(siteUrl);
        let moved = false;
        try {
          for (const url of pageOrder) {
            const current = page(siteUrl, url);
            const position = positions.get(url) as number;
            if (position !== current.data.position) {
              // Counted before the write: a failed write may still have reached the pod.
              moved ||= current.data.status === "published";
              baseline = replacePage(
                baseline,
                siteUrl,
                await repository.savePage(site(siteUrl), current, { ...current.data, position }),
              );
            }
          }
        } finally {
          // A partial reorder still leaves the public order behind the saved one.
          if (moved && target.data.publicUrl) void refresh(siteUrl);
        }
      });
    },
    /** Try again to bring the public files up to date. */
    updatePublic: (siteUrl: string) => refresh(siteUrl),
    /** Let readers back into a site that was closed in another app. */
    reopen: (siteUrl: string) => refresh(siteUrl, true),
  };
}
export type PublishWorkspace = ReturnType<typeof createPublishWorkspace>;
