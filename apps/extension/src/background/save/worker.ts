// AUTHORED-BY Claude Opus 5.6
/**
 * Saving a page to a pod, from draft to undo. Only this extension's own popup, side panel and
 * save window may ask; a page can neither start a save nor see that one happened, because
 * nothing here sends anything to a tab.
 */
import type { Profile } from '../../shared/messages';
import type {
  BookmarkVersion,
  PageDraft,
  SaveCalendarsResponse,
  SaveCheckResponse,
  SaveCommitResponse,
  SaveDefaults,
  SaveDraftResponse,
  SaveEditResponse,
  SaveItem,
  SaveKind,
  SaveRequest,
  SaveUndoResponse,
  SaveWaitingResponse,
} from '../../shared/save';
import type { TypedSave } from '../../shared/sign-in';
import { refusalMessage, savableAddress } from './address';
import { line, pageDraft } from './details';
<<<<<<< HEAD
import {
  NoAnswerError,
  SaveError,
  type SaveErrorCode,
  saveErrorCode,
  saveErrorMessage,
} from './errors';
=======
import { knownTags, readBookmark, removeBookmark, restoreBookmark, updateBookmark } from './edit';
import { SaveError, type SaveErrorCode, saveErrorCode, saveErrorMessage } from './errors';
>>>>>>> ext/edit
import { type PageReading, readTab } from './extract';
import {
  type CollectionSettings,
  calendarAudience,
  findSaved,
  listCalendars,
<<<<<<< HEAD
=======
  prepareSave,
  registerSaved,
  type SavedResource,
>>>>>>> ext/speed
  type Seen,
  type SeenStore,
  saveItem,
  undoSave,
} from './library';
<<<<<<< HEAD
import type { SavePod } from './pod';
import { isOffline, SaveQueue } from './queue';
=======
import { quickly, type SavePod } from './pod';
>>>>>>> ext/speed

const DRAFTS = 'solid:save-drafts';
const RECEIPTS = 'solid:save-receipts';
const SEEN = 'solid:save-seen:';
const COLLECTIONS = 'solid:save-collections';
const MAX_DRAFTS = 5;
const MAX_RECEIPTS = 20;
const CHECK_TIMEOUT_MS = 8_000;
/** Less than the 30 seconds Chrome keeps an idle worker for. */
const AFTER_SAVE_MS = 25_000;
/** Refusals that hold whatever became of an earlier request in the same save. */
const DEFINITE: ReadonlySet<SaveErrorCode> = new Set<SaveErrorCode>([
  'private',
  'forbidden',
  'busy',
  'full',
  'invalid',
  'calendars',
]);
/** Refusals that only the pod itself can give. */
const ANSWERED: ReadonlySet<SaveErrorCode> = new Set<SaveErrorCode>(['forbidden', 'busy', 'full']);
const KINDS: ReadonlySet<unknown> = new Set<SaveKind>(['bookmark', 'recipe', 'event']);

export const SAVE_COMMAND = 'save-page';
const MENUS = {
  'solid-save-page': { title: 'Save page to your pod', contexts: ['page'] },
  'solid-save-link': { title: 'Save link to your pod', contexts: ['link'] },
  'solid-save-selection': { title: 'Save selection to your pod', contexts: ['selection'] },
} as const;

/** A draft made when the person chose a menu item or pressed the shortcut. */
type StoredDraft = HeldSave | { readonly error: string };
/** A page on its way to the save form, with what the person had already put in that form. */
export interface HeldSave {
  readonly draft: PageDraft;
  readonly typed?: TypedSave;
}
interface Receipt {
  readonly profileId: string;
  readonly url: string;
  readonly etag: string;
  /** What a removed bookmark held; its undo puts this back. */
  readonly removed?: string;
}

export interface SaveDependencies {
  profiles(): Promise<{ profiles: readonly Profile[]; defaultProfileId: string | null }>;
  defaults(): Promise<SaveDefaults>;
  /** Run with one account's pod; null when the account is signed out or its session ended. */
  withPod<T>(profileId: string, task: (pod: SavePod) => Promise<T>): Promise<T | null>;
}

/**
 * Whether a message comes from one of this extension's save surfaces, in a top frame. Chrome
 * attests the id, origin and URL; a content script carries the web page's origin and URL.
 */
export function isSaveSurface(sender: chrome.runtime.MessageSender | undefined): boolean {
  const origin = `chrome-extension://${chrome.runtime.id}`;
  return (
    sender?.id === chrome.runtime.id &&
    sender.origin === origin &&
    !sender.frameId &&
    ['popup/popup.html', 'sidepanel/sidepanel.html', 'save/save.html'].some(
      (path) => sender.url?.split(/[?#]/)[0] === `${origin}/${path}`,
    )
  );
}

export class SaveWorker {
  /** One change at a time to each small list kept in session storage. */
  private tail: Promise<unknown> = Promise.resolve();
  readonly queue: SaveQueue;
  constructor(private readonly deps: SaveDependencies) {
    this.queue = new SaveQueue({
      profiles: () => deps.profiles(),
      save: (profileId, webId, item) => this.save(profileId, item, webId),
      check: (profileId, item) =>
        this.check({
          type: 'SOLID_SAVE_CHECK',
          kind: item.kind,
          profileId,
          url: item.url,
          ...(item.kind === 'event' ? { start: item.start } : {}),
        }),
    });
  }

  private async session<T>(key: string): Promise<Record<string, T>> {
    return ((await chrome.storage.session.get(key))[key] as Record<string, T> | undefined) ?? {};
  }
  private update<T>(
    key: string,
    change: (entries: Record<string, T>) => Record<string, T>,
  ): Promise<void> {
    const run = this.tail.then(async () => {
      await chrome.storage.session.set({ [key]: change(await this.session<T>(key)) });
    });
    this.tail = run.catch(() => {});
    return run;
  }

  /** Drop what this account's saves left behind when it signs out or is removed. */
  async forget(profileId: string): Promise<void> {
    if (!chrome.storage.session) return;
    await this.update<Receipt>(RECEIPTS, (receipts) =>
      Object.fromEntries(
        Object.entries(receipts).filter(([, receipt]) => receipt.profileId !== profileId),
      ),
    );
    // In turn after any check still writing down what it read.
    await this.update(SEEN + profileId, () => ({}));
    await chrome.storage.session.remove(SEEN + profileId);
  }

  async handle(
    message: SaveRequest,
    sender: chrome.runtime.MessageSender | undefined,
  ): Promise<
    | SaveDraftResponse
    | SaveCheckResponse
    | SaveCalendarsResponse
    | SaveCommitResponse
    | SaveEditResponse
    | SaveUndoResponse
    | SaveWaitingResponse
  > {
    if (!isSaveSurface(sender)) return { error: 'Saving needs the extension’s own window.' };
    try {
      switch (message.type) {
        case 'SOLID_SAVE_DRAFT':
          return await this.draft(message);
        case 'SOLID_SAVE_CHECK':
          return await this.check(message);
        case 'SOLID_SAVE_CALENDARS':
          return await this.calendars(message.profileId);
        case 'SOLID_SAVE_COMMIT':
          return await this.commit(message.profileId, message.item);
        case 'SOLID_SAVE_UPDATE': {
          const settings = await collectionSettings();
          await this.write(message.profileId, (pod) =>
            updateBookmark(pod, message.bookmark, message.changes, settings),
          );
          return { ok: true };
        }
        case 'SOLID_SAVE_REMOVE':
          return await this.remove(message.profileId, message.bookmark);
        case 'SOLID_SAVE_UNDO':
          return await this.undo(message.undoId);
        case 'SOLID_SAVE_WAITING':
          return await this.waiting(message);
      }
    } catch (error) {
      return {
        error: saveErrorMessage(error),
        ...(saveErrorCode(error) === 'unconfirmed' ? { unconfirmed: true } : {}),
        ...(['changed', 'gone'].includes(saveErrorCode(error)) && 'bookmark' in message
          ? { changed: true }
          : {}),
        ...(saveErrorCode(error) === 'signed-out' ? { signedOut: true } : {}),
      };
    }
  }

  /** Why an account's pod gave no answer: signed out, or `otherwise` while it is still active. */
  private async ended(profileId: string, otherwise: SaveError): Promise<SaveError> {
    const { profiles } = await this.deps.profiles();
    return profiles.some(({ id, sessionState }) => id === profileId && sessionState === 'active')
      ? otherwise
      : new SaveError('signed-out');
  }

  private async draft(
    message: Extract<SaveRequest, { type: 'SOLID_SAVE_DRAFT' }>,
  ): Promise<SaveDraftResponse> {
    const defaults = await this.deps.defaults();
    const stored: StoredDraft | undefined =
      'draftId' in message
        ? own(await this.session<StoredDraft>(DRAFTS), message.draftId)
        : Number.isInteger(message.tabId)
          ? await this.tabDraft(message.tabId, defaults)
          : undefined;
    if (!stored) return { error: 'This page is no longer waiting to be saved. Try again.' };
    if ('error' in stored) return { error: stored.error };
    const { profiles, defaultProfileId } = await this.deps.profiles();
    const active = profiles.filter((profile) => profile.sessionState === 'active');
    // An account a website added may be someone else's: the person has to pick it themselves.
    const theirs = active.filter(({ addedByPage }) => !addedByPage);
    // Some providers keep many accounts on one site, so the site alone may not tell two apart.
    const site = ({ webId }: { webId: string }) => new URL(webId).host;
    const shown = (profile: (typeof active)[number]) => {
      const { host, pathname } = new URL(profile.webId);
      return active.filter((other) => site(other) === host).length > 1 && pathname !== '/'
        ? line(host + pathname, 120)
        : host;
    };
    return {
      ok: true,
      draft: stored.draft,
      ...(stored.typed ? { typed: stored.typed } : {}),
      defaults,
      accounts: active.map((profile) => ({
        id: profile.id,
        // The name comes from the account's own profile, so it can claim anything.
        label: line(profile.label, 60),
        webId: profile.webId,
        host: shown(profile),
        ...(profile.addedByPage ? { addedByPage: true } : {}),
      })),
      profileId: (theirs.find(({ id }) => id === defaultProfileId) ?? theirs.at(0))?.id ?? null,
    };
  }

  private async tabDraft(
    tabId: number,
    defaults: SaveDefaults,
    chosen?: { readonly address?: string; readonly title?: string; readonly selection?: string },
  ): Promise<StoredDraft> {
    const before = await chrome.tabs.get(tabId).catch(() => undefined);
    // The tab went elsewhere after the menu was used: save the page the person was looking at,
    // with what they selected there, and take nothing from the page that replaced it.
    if (chosen?.address && before?.url !== chosen.address) return chosenDraft(chosen);
    const address = before?.url || before?.pendingUrl;
    if (!savableAddress(address)) return { error: refusalMessage(address) };
    const read = await readTab(tabId);
    const tab = (await chrome.tabs.get(tabId).catch(() => undefined)) ?? before;
    const url = savableAddress(tab?.url);
    if (!url) return { error: refusalMessage(tab?.url) };
    if (chosen?.address && tab?.url !== chosen.address) return chosenDraft(chosen);
    // The tab moved on while it was being read: keep its new address, not the old content.
    const reading: PageReading | null = tab?.url === before?.url ? read : null;
    return {
      draft: pageDraft(url, tab?.title, reading, {
        selection: chosen?.selection,
        suggest: defaults.suggest,
      }),
    };
  }

  private async check(
    message: Extract<SaveRequest, { type: 'SOLID_SAVE_CHECK' }>,
  ): Promise<SaveCheckResponse> {
    const { kind } = message;
    const url = savableAddress(message.url);
    if (!url || !KINDS.has(kind)) return { ok: true };
    const result = await this.deps.withPod(message.profileId, async (pod) => {
      // The form asks this when it opens: get ready for the save alongside.
      void prepareSave(quickly(pod), kind).catch(() => {});
      const calendars = kind === 'event' ? await listCalendars(quickly(pod)) : undefined;
      const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
      const progress = { made: false };
      try {
        const bounded = { ...pod, signal: AbortSignal.any([pod.signal, timeout]) };
        const saved = await findSaved(
          bounded,
          { kind, url, ...(message.start ? { start: String(message.start) } : {}) },
          this.seen(message.profileId, pod.signal, progress),
          calendars?.calendars,
        );
        if (saved) {
          const { url: file, ...found } = saved;
          // Read now, whatever was remembered: this is the version an edit will name.
          const bookmark =
            kind === 'bookmark'
              ? await readBookmark(bounded, file).catch(() => undefined)
              : undefined;
          return { ok: true, saved: { ...found, ...(bookmark ? { bookmark } : {}) } };
        }
        return { ok: true, ...(saved === null && !calendars?.incomplete ? { checked: true } : {}) };
      } catch (error) {
        // Not knowing only risks a second copy, so a slow or refusing pod doesn't block the save.
        if (timeout.aborted) return { ok: true, ...(progress.made ? { more: true } : {}) };
        return {
          ok: true,
          ...(saveErrorCode(error) === 'unreachable' ? { unreachable: true } : {}),
        };
      }
    });
    if (!result) throw await this.ended(message.profileId, new SaveError('unreachable'));
    const tags = kind === 'event' ? [] : await this.tags(message.profileId);
    return { ...result, ...(tags.length ? { tags } : {}) };
  }

  /** The tags of the bookmarks this account's checks have read. */
  private async tags(profileId: string): Promise<string[]> {
    const seen = await this.session<Record<string, Seen>>(SEEN + profileId);
    return knownTags(Object.assign({}, ...Object.values(seen)));
  }

  private async calendars(profileId: string): Promise<SaveCalendarsResponse> {
    const result = await this.deps.withPod(profileId, async (account) => {
      // What the form says about who can see a calendar is read as it is asked.
      const pod = quickly(account, true);
      const { calendars, incomplete } = await listCalendars(pod);
      return {
        ok: true,
        calendars: await Promise.all(
          calendars.map(async (calendar) => ({
            url: calendar.url,
            title: calendar.title,
            audience: await calendarAudience(pod, calendar),
          })),
        ),
        ...(incomplete ? { incomplete } : {}),
      };
    });
    if (!result) throw await this.ended(profileId, new SaveError('unreachable'));
    return result;
  }

  private seen(profileId: string, account: AbortSignal, progress: { made: boolean }): SeenStore {
    const key = SEEN + profileId;
    const held = async (folder: string) =>
      (await this.session<Record<string, Seen>>(key))[folder] ?? {};
    return {
      get: held,
      // Best effort: without it the next check reads the folder again.
      set: async (folder, seen) => {
        if (Object.keys(seen).length > Object.keys(await held(folder)).length) progress.made = true;
        // Once the account signs out or is removed, nothing about it may be written down again.
        await this.update<Record<string, Seen>>(key, (all) =>
          account.aborted ? all : { ...all, [folder]: seen },
        ).catch(() => {});
      },
    };
  }

  private async waiting(
    message: Extract<SaveRequest, { type: 'SOLID_SAVE_WAITING' }>,
  ): Promise<SaveWaitingResponse> {
    let error: string | undefined;
    try {
      if (message.action === 'open') void this.queue.run().catch(() => {});
      else if (message.action === 'send') await this.queue.sendNow(message.id);
      else if (message.action === 'remove') await this.queue.remove(message.id);
    } catch (failure) {
      error = saveErrorMessage(failure);
    }
    return { waiting: await this.queue.list(), ...(error ? { error } : { ok: true }) };
  }

  private async commit(profileId: string, item: SaveItem): Promise<SaveCommitResponse> {
    if (!item || typeof item !== 'object') throw new SaveError('invalid');
    try {
      if (!isOffline()) return await this.save(profileId, item);
    } catch (error) {
      if (saveErrorCode(error) !== 'offline') throw error;
    }
    await this.queue.add(profileId, item);
    return { ok: true, waiting: isOffline() ? 'offline' : 'unreachable' };
  }

  /** Write one item with one account. Code `offline` means that no write left this computer. */
  private async save(
    profileId: string,
    item: SaveItem,
    webId?: string,
  ): Promise<SaveCommitResponse> {
    const settings = await collectionSettings();
<<<<<<< HEAD
    // Whether any write left, and whether one left without an answer that settles it.
    const writes = { sent: false, unanswered: false, silent: false };
    let saved: SavedResource | null;
    try {
<<<<<<< HEAD
      saved = await this.deps.withPod(profileId, (pod) => {
        if (webId !== undefined && pod.webId !== webId) throw new SaveError('signed-out');
        return saveItem({ ...pod, fetch: watchWrites(pod.fetch, writes) }, item, settings);
      });
=======
      saved = await this.deps.withPod(profileId, (pod) =>
        saveItem(quickly({ ...pod, fetch: watchWrites(pod.fetch, writes) }), item, settings),
      );
>>>>>>> ext/speed
    } catch (error) {
      const code = saveErrorCode(error);
      if (code === 'failed' ? writes.sent : writes.unanswered && !DEFINITE.has(code))
        throw new SaveError('unconfirmed');
      if (!writes.sent && (code === 'unreachable' || (writes.silent && !ANSWERED.has(code))))
        throw new SaveError('offline');
      throw error;
    }
    if (!saved) {
      if (writes.sent) throw new SaveError('unconfirmed');
      throw await this.ended(profileId, new SaveError('stopped'));
    }
<<<<<<< HEAD
=======
    const saved = await this.write(profileId, (pod) => saveItem(pod, item, settings));
>>>>>>> ext/edit
=======
    void this.afterSave(profileId, saved.kind, settings);
>>>>>>> ext/speed
    const { etag } = saved;
    if (!etag) return { ok: true, openUrl: saved.openUrl };
    const undoId = crypto.randomUUID();
    try {
      await this.keep(undoId, { profileId, url: saved.url, etag });
    } catch {
      return { ok: true, openUrl: saved.openUrl };
    }
    return { ok: true, openUrl: saved.openUrl, undoId };
  }

<<<<<<< HEAD
  private keep(undoId: string, receipt: Receipt): Promise<void> {
    return this.update<Receipt>(RECEIPTS, (receipts) => ({
      ...latest(receipts, MAX_RECEIPTS - 1),
      [undoId]: receipt,
    }));
  }

  private async remove(profileId: string, bookmark: BookmarkVersion): Promise<SaveEditResponse> {
    const undoId = crypto.randomUUID();
    let kept = false;
    const undo = () => (kept ? { undoId } : {});
    try {
      await this.write(profileId, (pod) =>
        removeBookmark(pod, bookmark, async (removed) => {
          // Signing out meanwhile drops what the account left, and this must not come after it.
          pod.signal.throwIfAborted();
          await this.keep(undoId, { profileId, url: bookmark.url, etag: '', removed }).then(
            () => {
              kept = true;
            },
            () => {},
          );
        }),
      );
      return { ok: true, ...undo() };
    } catch (error) {
      if (saveErrorCode(error) === 'unconfirmed')
        return { error: saveErrorMessage(error), unconfirmed: true, ...undo() };
      await this.update<Receipt>(RECEIPTS, ({ [undoId]: _unused, ...rest }) => rest);
      throw error;
    }
  }

  /** Run a task that writes. Its error says whether something may have been stored. */
  private async write<T>(profileId: string, task: (pod: SavePod) => Promise<T>): Promise<T> {
    // Whether any write left, and whether one left without an answer that settles it.
    const writes = { sent: false, unanswered: false };
    let done: { readonly value: T } | null;
    try {
      done = await this.deps.withPod(profileId, async (pod) => ({
        value: await task({ ...pod, fetch: watchWrites(pod.fetch, writes) }),
      }));
    } catch (error) {
      const code = saveErrorCode(error);
      if (code === 'failed' ? writes.sent : writes.unanswered && !DEFINITE.has(code))
        throw new SaveError('unconfirmed');
      throw error;
    }
    if (!done) {
      if (writes.sent) throw new SaveError('unconfirmed');
      throw await this.ended(profileId, new SaveError('stopped'));
    }
    return done.value;
=======
  /** What the save itself doesn't depend on. The person has already been told it is saved. */
  private async afterSave(
    profileId: string,
    kind: SaveKind,
    settings: CollectionSettings,
  ): Promise<void> {
    const limit = AbortSignal.timeout(AFTER_SAVE_MS);
    await this.deps
      .withPod(profileId, async (pod) => {
        const send: typeof fetch = (input, init) => {
          const own = init?.signal;
          return pod.fetch(input, { ...init, signal: own ? AbortSignal.any([own, limit]) : limit });
        };
        // Its failure says nothing about where the pod is, so it doesn't end the operation.
        await registerSaved(quickly({ ...pod, fetch: send }), kind, settings).catch(() => {});
      })
      .catch(() => {});
>>>>>>> ext/speed
  }

  private async undo(undoId: string): Promise<SaveUndoResponse> {
    const receipt = own(await this.session<Receipt>(RECEIPTS), undoId);
    if (!receipt) return { error: 'This save can no longer be undone here.' };
    const done = await this.deps.withPod(receipt.profileId, async (pod) => {
<<<<<<< HEAD
      if (receipt.removed === undefined) await undoSave(pod, receipt.url, receipt.etag);
      else await restoreBookmark(pod, receipt.url, receipt.removed);
=======
      await undoSave(quickly(pod), receipt.url, receipt.etag);
>>>>>>> ext/speed
      return true;
    });
    if (!done)
      throw await this.ended(
        receipt.profileId,
        new SaveError('failed', 'We can’t confirm the undo. Check your pod.'),
      );
    await this.update<Receipt>(RECEIPTS, ({ [undoId]: _done, ...rest }) => rest);
    return { ok: true };
  }

  /** Open the save window for a menu choice or the keyboard shortcut. */
  async open(request: {
    tabId?: number;
    link?: string;
    selection?: string;
    /** The tab's address and title when the person chose. */
    address?: string;
    title?: string;
  }): Promise<void> {
    const defaults = await this.deps.defaults();
    let stored: StoredDraft;
    if (request.link !== undefined) {
      // Another page: its address is all we know, and nothing is fetched to find out more.
      const url = savableAddress(request.link);
      stored = url
        ? { draft: pageDraft(url, '', { description: '', selection: '', blocks: [] }, defaults) }
        : { error: refusalMessage(request.link) };
    } else if (request.tabId === undefined) stored = { error: refusalMessage(undefined) };
    else stored = await this.tabDraft(request.tabId, defaults, request);
    await this.openDraft(stored);
  }

  /** The page in a tab, for a save that has to wait for a sign-in. */
  async pageToSave(request: {
    tabId: number;
    address?: string;
    title?: string;
  }): Promise<HeldSave | undefined> {
    if (!Number.isInteger(request.tabId)) return undefined;
    const stored = await this.tabDraft(request.tabId, await this.deps.defaults(), request);
    return 'draft' in stored ? stored : undefined;
  }

  /** Sign-out: a draft that carries what the person typed goes with it. */
  async forgetTyped(): Promise<void> {
    if (!chrome.storage.session) return;
    await this.update<StoredDraft>(DRAFTS, (drafts) =>
      Object.fromEntries(
        Object.entries(drafts).filter(([, stored]) => !('typed' in stored && stored.typed)),
      ),
    );
  }

  async openDraft(stored: StoredDraft): Promise<void> {
    const id = crypto.randomUUID();
    await this.update<StoredDraft>(DRAFTS, (drafts) => ({
      ...latest(drafts, MAX_DRAFTS - 1),
      [id]: stored,
    }));
    await chrome.windows.create({
      url: chrome.runtime.getURL(`save/save.html?draft=${id}`),
      type: 'popup',
      width: 460,
      height: 720,
    });
  }

  /** The right-click items, the keyboard shortcut, and sending what is waiting. */
  register(): void {
    const send = () => void this.queue.run().catch(() => {});
    globalThis.addEventListener?.('online', send);
    send();
    const create = () => {
      if (!chrome.contextMenus?.remove) return;
      for (const [id, { title, contexts }] of Object.entries(MENUS)) {
        chrome.contextMenus.remove(id, () => {
          void chrome.runtime.lastError;
          chrome.contextMenus.create(
            {
              id,
              title,
              contexts: [...contexts],
              documentUrlPatterns: ['http://*/*', 'https://*/*'],
              ...(id === 'solid-save-link'
                ? { targetUrlPatterns: ['http://*/*', 'https://*/*'] }
                : {}),
            },
            () => void chrome.runtime.lastError,
          );
        });
      }
    };
    chrome.runtime.onInstalled.addListener(create);
    create();
    chrome.contextMenus?.onClicked.addListener((info, tab) => {
      if (typeof info.menuItemId !== 'string' || !Object.hasOwn(MENUS, info.menuItemId)) return;
      void this.open(
        info.menuItemId === 'solid-save-link'
          ? { link: info.linkUrl ?? '' }
          : {
              tabId: tab?.id,
              address: tab?.url ?? info.pageUrl,
              title: tab?.title,
              ...(info.menuItemId === 'solid-save-selection'
                ? { selection: info.selectionText ?? '' }
                : {}),
            },
      ).catch(() => {});
    });
    chrome.commands?.onCommand.addListener((command, tab) => {
      if (command === SAVE_COMMAND)
        void this.open({ tabId: tab?.id, address: tab?.url, title: tab?.title }).catch(() => {});
    });
  }
}

/** A draft from what Chrome said about a page when it was chosen, without reading any page. */
function chosenDraft(chosen: {
  readonly address?: string;
  readonly title?: string;
  readonly selection?: string;
}): StoredDraft {
  const url = savableAddress(chosen.address);
  if (!url) return { error: refusalMessage(chosen.address) };
  const reading: PageReading = { description: '', selection: '', blocks: [] };
  return {
    draft: pageDraft(url, chosen.title, reading, { selection: chosen.selection, suggest: false }),
  };
}

/**
 * Notes each write that leaves, any whose answer was lost or came from a failing server, and
 * whether a read got no answer.
 */
function watchWrites(
  send: typeof fetch,
  writes: { sent: boolean; unanswered: boolean; silent: boolean },
): typeof fetch {
  return async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (/^(?:GET|HEAD|OPTIONS)$/i.test(method))
      return send(input, init).catch((error) => {
        if (error instanceof NoAnswerError) writes.silent = true;
        throw error;
      });
    writes.sent = true;
    try {
      const response = await send(input, init);
      // 501 and 507 say that nothing was stored; other server errors can follow a stored write.
      if (response.status >= 500 && response.status !== 501 && response.status !== 507)
        writes.unanswered = true;
      return response;
    } catch (error) {
      writes.unanswered = true;
      throw error;
    }
  };
}

/** An entry by an id from a message, never an inherited name such as `constructor`. */
function own<T>(entries: Record<string, T>, id: unknown): T | undefined {
  return typeof id === 'string' && Object.hasOwn(entries, id) ? entries[id] : undefined;
}

/** The newest entries. Ids are UUIDs, so object order is insertion order. */
function latest<T>(entries: Record<string, T>, count: number): Record<string, T> {
  return Object.fromEntries(Object.entries(entries).slice(-count));
}

/** Bookmarks' folder address on pods that choose it themselves, kept between sessions. */
async function collectionSettings(): Promise<CollectionSettings> {
  const stored: unknown = (await chrome.storage.local.get(COLLECTIONS))[COLLECTIONS];
  const values = new Map(
    Object.entries((stored ?? {}) as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
      void chrome.storage.local.set({ [COLLECTIONS]: Object.fromEntries(values) }).catch(() => {});
    },
  };
}

const MAX_TYPED = 50_000;
/** A half-filled form handed back by a save surface. The save checks every field again. */
export function typedSave({
  draft,
  typed,
}: {
  draft: unknown;
  typed: unknown;
}): HeldSave | undefined {
  const page = draft as PageDraft | undefined;
  const { kind, values } = (typed ?? {}) as TypedSave;
  if (!page || savableAddress(page.url) !== page.url || !KINDS.has(kind) || !values)
    return undefined;
  const text = (fields: unknown) =>
    Object.fromEntries(
      Object.entries((fields ?? {}) as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .map(([name, value]) => [name, value.slice(0, MAX_TYPED)]),
    );
  return {
    draft: page,
    typed: {
      kind,
      values: {
        bookmark: text(values.bookmark),
        recipe: text(values.recipe),
        event: text(values.event),
      },
    },
  };
}
