// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import {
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

/** Each site's pages are themselves read a dozen at a time. */
const SITE_CONCURRENCY = 4;
/** How long a deleted draft can be brought back. */
export const UNDO_TIME = 6000;

export interface PublishData {
  sites: StoredSite[];
  pages: Record<string, StoredPage[]>;
  invalid: { url: string }[];
}
export interface PublishSnapshot extends PublishData {
  status: "loading" | "ready" | "error";
  pending: number;
  error: string | null;
  /** Public sites whose readers do not yet see everything that is saved. */
  outdated: readonly string[];
  /** Sites with published pages that readers can't open, because they were closed in another app. */
  closed: readonly string[];
}
type Change = (data: PublishData) => PublishData;
export const CHANGED_ELSEWHERE = "This was changed in another tab or on another device.";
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
  let baseline: PublishData = { sites: [], pages: {}, invalid: [] };
  let pending: { id: number; preview: Change }[] = [];
  let snapshot: PublishSnapshot = {
    ...baseline,
    status: "loading",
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
  /** Drafts out of sight that are deleted once there has been time to undo that. */
  const leaving = new Map<string, () => void>();
  let uploads = 0;
  let generation = 0;
  let checking = 0;
  let nextId = 0;
  let active = true;
  let queue = Promise.resolve();
  const listeners = new Set<() => void>();
  function emit(status = snapshot.status, error = snapshot.error) {
    if (!active) return;
    let visible = pending.reduce((value, change) => change.preview(value), baseline);
    if (leaving.size)
      visible = {
        ...visible,
        pages: Object.fromEntries(
          Object.entries(visible.pages).map(([url, pages]) => [
            url,
            pages.filter((entry) => !leaving.has(entry.url)),
          ]),
        ),
      };
    snapshot = {
      ...visible,
      status,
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
  const page = (siteUrl: string, url: string) => {
    const found = baseline.pages[siteUrl]?.find((entry) => entry.url === url);
    if (!found) throw new PublicationError("This page has not been saved. Reload and try again.");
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
      const { items: sites, invalid: siteInvalid } = await repository.listSites();
      const invalid = [...siteInvalid];
      const pages: PublishData["pages"] = {};
      const listings = await mapConcurrent(
        sites,
        async (value) => ({ url: value.url, listing: await repository.listPages(value) }),
        SITE_CONCURRENCY,
      );
      for (const { url, listing } of listings) {
        pages[url] = listing.items;
        invalid.push(...listing.invalid);
      }
      if (!active || version !== generation || pending.length) return;
      baseline = { sites, pages, invalid };
      outdated.clear();
      emit("ready", null);
      void catchUp();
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
    return !!published && (await repository.isClosed(site(siteUrl)));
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
  async function catchUp() {
    const check = ++checking;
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
        current = shut || (await repository.isCurrent(value, { items, invalid }));
      } catch {
        // The public site can't be read now. It is checked again the next time Publish opens.
        continue;
      }
      if (!active || check !== checking) return;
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
      const { items: sites, invalid } = await repository.listSites();
      const found = sites.find((entry) => entry.url === siteUrl);
      if (found) baseline = replaceSite(baseline, found);
      else if (!invalid.some((entry) => entry.url === siteUrl))
        baseline = withoutSite(siteUrl)(baseline);
      await rereadPages(siteUrl);
    } catch {
      // Storage can't be reached at all, so what was last read still stands.
    }
  }
  async function rereadPages(siteUrl: string) {
    const { items } = await repository.listPages(site(siteUrl));
    baseline = { ...baseline, pages: { ...baseline.pages, [siteUrl]: items } };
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
        if (current.data.publicUrl) {
          baseline = replaceSite(baseline, await repository.refreshPublic(current, reopen));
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
    if (pending.length || uploads || leaving.size)
      navigation?.addEventListener("beforeunload", beforeUnload);
    else navigation?.removeEventListener("beforeunload", beforeUnload);
  }
  function mutate(preview: Change, persist: () => Promise<void>): Promise<boolean> {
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
  const withoutSite =
    (siteUrl: string): Change =>
    (value) => ({
      ...value,
      sites: value.sites.filter((s) => s.url !== siteUrl),
      pages: Object.fromEntries(Object.entries(value.pages).filter(([url]) => url !== siteUrl)),
    });
  function deletePage(siteUrl: string, url: string) {
    const without: Change = (value) => ({
      ...value,
      pages: {
        ...value.pages,
        [siteUrl]: (value.pages[siteUrl] ?? []).filter((p) => p.url !== url),
      },
    });
    return mutate(without, async () => {
      const gone = page(siteUrl, url);
      try {
        const saved = await repository.deletePage(site(siteUrl), gone);
        baseline = without(replaceSite(baseline, saved));
      } catch (error) {
        if (gone.data.status === "published") outdated.add(siteUrl);
        await reread(siteUrl);
        throw error;
      }
    });
  }
  return {
    /** Editors that have closed with a save on its way, by page. */
    closing: new Map<string, Promise<unknown>>(),
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    dispose() {
      // Nobody is left to undo these.
      for (const finish of [...leaving.values()]) finish();
      active = false;
      ++generation;
      listeners.clear();
    },
    createSite(key: string, data: SiteData) {
      const url = new URL(`publish/${key}/site.ttl`, root).href;
      const optimistic: StoredSite = { url, etag: "", data };
      return {
        url,
        saved: mutate(
          (value) => replaceSite(value, optimistic),
          async () => {
            baseline = replaceSite(baseline, await repository.createSite(key, data));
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
            baseline = replacePage(
              baseline,
              siteUrl,
              await repository.createPage(site(siteUrl), id, data),
            );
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
            throw error;
          }
        },
      );
    },
    deletePage,
    /** Delete a draft that can still be brought back for a moment. */
    deleteDraft(siteUrl: string, url: string) {
      let settle!: (deleted: boolean | Promise<boolean>) => void;
      const deleted = new Promise<boolean>((done) => {
        settle = done;
      });
      const end = () => {
        clearTimeout(timer);
        return leaving.delete(url);
      };
      const finish = () => {
        end();
        settle(deletePage(siteUrl, url));
      };
      const timer = setTimeout(finish, UNDO_TIME);
      leaving.set(url, finish);
      guardNavigation();
      emit();
      return {
        /** Whether it was really deleted, once that is known. */
        deleted,
        undo() {
          if (!end()) return;
          guardNavigation();
          emit();
          settle(false);
        },
      };
    },
    deleteSite(siteUrl: string) {
      return mutate(withoutSite(siteUrl), async () => {
        try {
          await repository.deleteSite(site(siteUrl));
          baseline = withoutSite(siteUrl)(baseline);
        } catch (error) {
          await reread(siteUrl);
          throw error;
        }
      });
    },
    settings(url: string, data: SiteData) {
      return mutate(
        (value) => {
          const current = value.sites.find((s) => s.url === url);
          if (!current) return value;
          const settings = { ...data };
          // Publication belongs to the confirmed site, even when this form predates it.
          if (current.data.publicUrl) settings.publicUrl = current.data.publicUrl;
          else delete settings.publicUrl;
          return replaceSite(value, { ...current, data: settings });
        },
        async () => {
          const saved = await repository.saveSite(site(url), data);
          baseline = replaceSite(baseline, saved);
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
