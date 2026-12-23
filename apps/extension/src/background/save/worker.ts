// AUTHORED-BY Claude Opus 5.6
/**
 * Saving a page to a pod, from draft to undo. Only this extension's own popup, side panel and
 * save window may ask; a page can neither start a save nor see that one happened, because
 * nothing here sends anything to a tab.
 */
import type { Profile } from '../../shared/messages';
import type {
  PageDraft,
  SaveCheckResponse,
  SaveCommitResponse,
  SaveDefaults,
  SaveDraftResponse,
  SaveItem,
  SaveKind,
  SaveRequest,
  SaveUndoResponse,
} from '../../shared/save';
import { refusalMessage, savableAddress } from './address';
import { pageDraft } from './details';
import { SaveError, saveErrorMessage } from './errors';
import { type PageReading, readTab } from './extract';
import {
  type CollectionSettings,
  findSaved,
  listCalendars,
  type Seen,
  type SeenStore,
  saveItem,
  undoSave,
} from './library';
import type { SavePod } from './pod';

const DRAFTS = 'solid:save-drafts';
const RECEIPTS = 'solid:save-receipts';
const SEEN = 'solid:save-seen:';
const COLLECTIONS = 'solid:save-collections';
const MAX_DRAFTS = 5;
const MAX_RECEIPTS = 20;
const CHECK_TIMEOUT_MS = 8_000;
const KINDS: ReadonlySet<unknown> = new Set<SaveKind>(['bookmark', 'recipe', 'event']);

export const SAVE_COMMAND = 'save-page';
const MENUS = {
  'solid-save-page': { title: 'Save page to your pod', contexts: ['page'] },
  'solid-save-link': { title: 'Save link to your pod', contexts: ['link'] },
  'solid-save-selection': { title: 'Save selection to your pod', contexts: ['selection'] },
} as const;

/** A draft made when the person chose a menu item or pressed the shortcut. */
type StoredDraft = { readonly draft: PageDraft } | { readonly error: string };
interface Receipt {
  readonly profileId: string;
  readonly url: string;
  readonly etag: string;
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
  constructor(private readonly deps: SaveDependencies) {}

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
    await chrome.storage.session.remove(SEEN + profileId);
  }

  async handle(
    message: SaveRequest,
    sender: chrome.runtime.MessageSender | undefined,
  ): Promise<SaveDraftResponse | SaveCheckResponse | SaveCommitResponse | SaveUndoResponse> {
    if (!isSaveSurface(sender)) return { error: 'Saving needs the extension’s own window.' };
    try {
      switch (message.type) {
        case 'SOLID_SAVE_DRAFT':
          return await this.draft(message);
        case 'SOLID_SAVE_CHECK':
          return await this.check(message);
        case 'SOLID_SAVE_COMMIT':
          return await this.commit(message.profileId, message.item);
        case 'SOLID_SAVE_UNDO':
          return await this.undo(message.undoId);
      }
    } catch (error) {
      return { error: saveErrorMessage(error) };
    }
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
    return {
      ok: true,
      draft: stored.draft,
      defaults,
      accounts: active.map(({ id, label, webId }) => ({ id, label, host: new URL(webId).host })),
      profileId: active.some(({ id }) => id === defaultProfileId)
        ? defaultProfileId
        : (active.at(0)?.id ?? null),
    };
  }

  private async tabDraft(
    tabId: number,
    defaults: SaveDefaults,
    selection?: string,
  ): Promise<StoredDraft> {
    const before = await chrome.tabs.get(tabId).catch(() => undefined);
    const address = before?.url || before?.pendingUrl;
    if (!savableAddress(address)) return { error: refusalMessage(address) };
    const read = await readTab(tabId);
    const tab = (await chrome.tabs.get(tabId).catch(() => undefined)) ?? before;
    const url = savableAddress(tab?.url);
    if (!url) return { error: refusalMessage(tab?.url) };
    // The tab moved on while it was being read: keep its new address, not the old content.
    const reading: PageReading | null = tab?.url === before?.url ? read : null;
    return {
      draft: pageDraft(url, tab?.title, reading, { selection, suggest: defaults.suggest }),
    };
  }

  private async check(
    message: Extract<SaveRequest, { type: 'SOLID_SAVE_CHECK' }>,
  ): Promise<SaveCheckResponse> {
    const { kind } = message;
    const url = savableAddress(message.url);
    if (!url || !KINDS.has(kind)) return { ok: true };
    const result = await this.deps.withPod(message.profileId, async (pod) => {
      const calendars = kind === 'event' ? await listCalendars(pod) : [];
      const bounded: SavePod = {
        ...pod,
        signal: AbortSignal.any([pod.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
      };
      // Not knowing only risks a second copy, so a slow or refusing pod doesn't block the save.
      const saved = await findSaved(
        bounded,
        { kind, url, ...(message.start ? { start: String(message.start) } : {}) },
        this.seen(message.profileId),
        calendars,
      ).catch(() => undefined);
      return {
        ok: true,
        ...(saved ? { saved } : {}),
        ...(kind === 'event'
          ? { calendars: calendars.map(({ url: id, title }) => ({ url: id, title })) }
          : {}),
      };
    });
    if (!result) throw new SaveError('signed-out');
    return result;
  }

  private seen(profileId: string): SeenStore {
    const key = SEEN + profileId;
    return {
      get: async (folder) => (await this.session<Record<string, Seen>>(key))[folder] ?? {},
      // Best effort: without it the next check reads the folder again.
      set: (folder, seen) =>
        this.update<Record<string, Seen>>(key, (all) => ({ ...all, [folder]: seen })).catch(
          () => {},
        ),
    };
  }

  private async commit(profileId: string, item: SaveItem): Promise<SaveCommitResponse> {
    if (!item || typeof item !== 'object') throw new SaveError('invalid');
    const settings = await collectionSettings();
    const saved = await this.deps.withPod(profileId, (pod) => saveItem(pod, item, settings));
    if (!saved) throw new SaveError('signed-out');
    const { etag } = saved;
    if (!etag) return { ok: true, openUrl: saved.openUrl };
    const undoId = crypto.randomUUID();
    try {
      await this.update<Receipt>(RECEIPTS, (receipts) => ({
        ...latest(receipts, MAX_RECEIPTS - 1),
        [undoId]: { profileId, url: saved.url, etag },
      }));
    } catch {
      return { ok: true, openUrl: saved.openUrl };
    }
    return { ok: true, openUrl: saved.openUrl, undoId };
  }

  private async undo(undoId: string): Promise<SaveUndoResponse> {
    const receipt = own(await this.session<Receipt>(RECEIPTS), undoId);
    if (!receipt) return { error: 'This save can no longer be undone here.' };
    const done = await this.deps.withPod(receipt.profileId, async (pod) => {
      await undoSave(pod, receipt.url, receipt.etag);
      return true;
    });
    if (!done) throw new SaveError('signed-out');
    await this.update<Receipt>(RECEIPTS, ({ [undoId]: _done, ...rest }) => rest);
    return { ok: true };
  }

  /** Open the save window for a menu choice or the keyboard shortcut. */
  async open(request: { tabId?: number; link?: string; selection?: string }): Promise<void> {
    const defaults = await this.deps.defaults();
    let stored: StoredDraft;
    if (request.link !== undefined) {
      // Another page: its address is all we know, and nothing is fetched to find out more.
      const url = savableAddress(request.link);
      stored = url
        ? { draft: pageDraft(url, '', { description: '', selection: '', blocks: [] }, defaults) }
        : { error: refusalMessage(request.link) };
    } else if (request.tabId === undefined) stored = { error: refusalMessage(undefined) };
    else stored = await this.tabDraft(request.tabId, defaults, request.selection);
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

  /** The right-click items and the keyboard shortcut. */
  register(): void {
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
              ...(info.menuItemId === 'solid-save-selection'
                ? { selection: info.selectionText ?? '' }
                : {}),
            },
      ).catch(() => {});
    });
    chrome.commands?.onCommand.addListener((command, tab) => {
      if (command === SAVE_COMMAND) void this.open({ tabId: tab?.id }).catch(() => {});
    });
  }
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
