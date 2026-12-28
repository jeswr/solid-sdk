// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Saves kept on this computer until the pod can be reached. Each belongs to the account it was
 * made with and is sent only with that account, one at a time. An item is removed once it is in
 * the pod, when the person removes it, and when its account signs out or is removed.
 */
import type { Profile } from '../../shared/messages';
import {
  type SaveCheckResponse,
  type SaveItem,
  type SaveWaiting,
  UNCONFIRMED,
} from '../../shared/save';
import { line } from './details';
import { SaveError, type SaveErrorCode, saveErrorCode, saveErrorMessage } from './errors';
import { checkItem } from './library';

export const WAITING = 'solid:save-waiting';
export const MAX_WAITING = 50;
const MAX_ITEM_BYTES = 200_000;
const MAX_ACCOUNT_BYTES = 1_000_000;
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
/** Each check of a large library reads a few seconds' worth of it. */
const MAX_CHECKS = 10;
/** Nothing is wrong with the item itself, so it is tried again at the next chance. */
const TRY_AGAIN: ReadonlySet<SaveErrorCode> = new Set<SaveErrorCode>([
  'offline',
  'provider',
  'unreachable',
  'busy',
  'stopped',
  'calendars',
  'signed-out',
]);
/** The rest of the account's items would meet the same answer now. */
const STOP: ReadonlySet<SaveErrorCode> = new Set<SaveErrorCode>([
  'offline',
  'provider',
  'unreachable',
  'busy',
  'signed-out',
]);
const ALREADY = 'You already saved this page. Save it anyway to make another copy.';
const NOT_THERE = 'This page isn’t in your pod. You can save it again.';
const PICK_CALENDAR =
  'You have a calendar now. Save the event from its page again to choose where it goes.';

interface Entry {
  readonly id: string;
  readonly webId: string;
  readonly item: SaveItem;
  /** The event's times as instants: the computer may be in another time zone when it is sent. */
  readonly times?: { readonly zone: string; readonly start?: string; readonly end?: string };
  /** A send began and nothing has settled yet whether it reached the pod. */
  readonly unsure?: boolean;
  /** Why it waits for the person rather than for the connection. */
  readonly held?: string;
  /** What the last try said, for one that will be tried again. */
  readonly note?: string;
}
type Waiting = Record<string, readonly Entry[]>;

export interface QueueDependencies {
  profiles(): Promise<{ profiles: readonly Profile[] }>;
  /** Save with this account only if it still is `webId`. Rejects unless the item was stored. */
  save(profileId: string, webId: string, item: SaveItem): Promise<unknown>;
  check(
    profileId: string,
    item: SaveItem,
    webId: string,
    verify: boolean,
  ): Promise<SaveCheckResponse>;
}

export const isOffline = (): boolean => globalThis.navigator?.onLine === false;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const pageOf = (item: SaveItem) =>
  JSON.stringify([
    item.kind,
    item.url,
    ...(item.kind === 'event' ? [item.start, item.calendarUrl] : []),
  ]);

export class SaveQueue {
  /** One change at a time to the list. */
  private changes: Promise<unknown> = Promise.resolve();
  /** One sender at a time. */
  private sender: Promise<unknown> = Promise.resolve();
  private current?: string;
  private asked = false;
  constructor(private readonly deps: QueueDependencies) {}

  private async read(): Promise<Waiting> {
    return ((await chrome.storage.local.get(WAITING))[WAITING] as Waiting | undefined) ?? {};
  }
  private update(change: (all: Waiting) => Waiting | Promise<Waiting>): Promise<void> {
    const run = this.changes.then(async () => {
      const kept = Object.entries(await change(await this.read())).filter(
        ([, list]) => list.length,
      );
      if (kept.length) await chrome.storage.local.set({ [WAITING]: Object.fromEntries(kept) });
      else await chrome.storage.local.remove(WAITING);
    });
    this.changes = run.catch(() => {});
    return run;
  }
  private async change(profileId: string, id: string, to: Partial<Entry> | null): Promise<boolean> {
    let found = false;
    await this.update((all) => ({
      ...all,
      [profileId]: (all[profileId] ?? []).flatMap((entry) => {
        if (entry.id !== id) return [entry];
        found = true;
        return to ? [{ ...entry, ...to }] : [];
      }),
    }));
    return found;
  }

  /** Keep a save that never left this computer. Rejects, saying why, when it can't be kept. */
  async add(profileId: string, item: SaveItem, note?: string): Promise<void> {
    if (bytes(item) > MAX_ITEM_BYTES)
      throw new SaveError(
        'unreachable',
        'Your pod can’t be reached, and this page is too large to keep for later. Try again when you’re back.',
      );
    checkItem(item);
    // Someone has to have been told who can see that calendar.
    if (
      item.kind === 'event' &&
      item.calendarUrl &&
      (!item.audience || item.audience === 'unknown')
    )
      throw new SaveError('calendars', 'Check who can see this calendar before saving offline.');
    const full = new SaveError(
      'unreachable',
      'Your pod can’t be reached, and there’s no room to keep another page. Remove one that is waiting, or save this when you’re back.',
    );
    const instant = (value: string) =>
      value.length > 10 ? new Date(value).toISOString() : undefined;
    try {
      await this.update(async (all) => {
        const { profiles } = await this.deps.profiles();
        const account = profiles.find(({ id }) => id === profileId);
        if (account?.sessionState !== 'active') throw new SaveError('signed-out');
        // The same page kept twice is one page: the later version is what the person wants.
        const others = (all[profileId] ?? []).filter(
          (entry) =>
            entry.unsure || entry.id === this.current || pageOf(entry.item) !== pageOf(item),
        );
        const entry: Entry = {
          id: crypto.randomUUID(),
          webId: account.webId,
          item,
          ...(note ? { note } : {}),
          ...(item.kind === 'event' && !item.allDay
            ? { times: { zone: zone(), start: instant(item.start), end: instant(item.end) } }
            : {}),
        };
        const next = [...others, entry];
        if (next.length > MAX_WAITING || bytes(next) > MAX_ACCOUNT_BYTES) throw full;
        return { ...all, [profileId]: next };
      });
    } catch (error) {
      // Chrome's own storage can be full too.
      throw error instanceof SaveError ? error : full;
    }
  }

  /** Drop everything one account was going to save. */
  forget(profileId: string): Promise<void> {
    return this.update(({ [profileId]: _gone, ...rest }) => rest);
  }

  async remove(id: unknown): Promise<void> {
    if (id === this.current) throw new SaveError('failed', 'This page is being saved now.');
    await this.update((all) =>
      Object.fromEntries(
        Object.entries(all).map(([profileId, list]) => [
          profileId,
          list.filter((entry) => entry.id !== id),
        ]),
      ),
    );
  }

  async list(): Promise<SaveWaiting[]> {
    const [all, { profiles }] = [await this.read(), await this.deps.profiles()];
    return Object.entries(all).flatMap(([profileId, list]) => {
      const account = profiles.find(({ id }) => id === profileId);
      if (!account || account.sessionState === 'removing') return [];
      return list
        .filter((entry) => entry.webId === account.webId)
        .map(({ id, item, webId, held, note }) => ({
          id,
          profileId,
          title: line(item.title, 300) || item.url,
          webId,
          account: line(account.label, 60) || webId,
          ...(id === this.current ? { sending: true } : {}),
          ...(account.sessionState === 'active' ? {} : { signedOut: true }),
          ...(held || (account.sessionState === 'active' && note) ? { reason: held ?? note } : {}),
        }));
    });
  }

  /** Send everything that only waits for the connection. Safe to call at any time. */
  run(): Promise<void> {
    if (this.asked) return Promise.resolve();
    this.asked = true;
    return this.next(async () => {
      this.asked = false;
      const all = await this.read();
      const { profiles } = await this.deps.profiles();
      // Prune only the entries we checked. Another account may have joined in the meantime.
      const orphaned = new Set(
        Object.entries(all).flatMap(([id, list]) => {
          const owner = profiles.find((profile) => profile.id === id)?.webId;
          return list.filter((entry) => entry.webId !== owner).map((entry) => entry.id);
        }),
      );
      if (orphaned.size)
        await this.update((now) =>
          Object.fromEntries(
            Object.entries(now).map(([id, list]) => [
              id,
              list.filter((entry) => !orphaned.has(entry.id)),
            ]),
          ),
        );
      for (const { id: profileId, sessionState } of profiles) {
        if (sessionState !== 'active') continue;
        for (const { id } of all[profileId] ?? [])
          if (isOffline() || !(await this.send(profileId, id, false))) break;
      }
    });
  }

  /** Send one now, because the person asked. */
  sendNow(id: unknown): Promise<void> {
    return this.next(async () => {
      const found = Object.entries(await this.read()).find(([, list]) =>
        list.some((entry) => entry.id === id),
      );
      if (!found) return;
      if (isOffline()) throw new SaveError('offline', 'You’re still offline.');
      await this.send(found[0], String(id), true);
    });
  }
  private next(task: () => Promise<void>): Promise<void> {
    const run = this.sender.then(task);
    this.sender = run.catch(() => {});
    return run;
  }

  /** False when the account's other items should wait too. */
  private async send(profileId: string, id: string, asked: boolean): Promise<boolean> {
    const entry = (await this.read())[profileId]?.find((kept) => kept.id === id);
    // One held earlier is only looked for, in case it had reached the pod after all.
    if (!entry || (entry.held && !entry.unsure && !asked)) return true;
    this.current = id;
    let there: boolean | 'confirmed' | undefined;
    let writing = false;
    try {
      const { profiles } = await this.deps.profiles();
      const owner = profiles.find((profile) => profile.id === profileId);
      if (owner?.sessionState !== 'active' || owner.webId !== entry.webId) return false;
      const item = here(entry);
      there = await this.look(profileId, item, entry.webId, !!entry.unsure);
      if (there === 'confirmed' && entry.unsure) {
        await this.change(profileId, id, null);
        return true;
      }
      if (!asked) {
        const held = there
          ? ALREADY
          : entry.unsure || entry.held
            ? there === false
              ? NOT_THERE
              : (entry.held ?? UNCONFIRMED)
            : undefined;
        if (held) {
          if (held !== entry.held) await this.change(profileId, id, { held });
          return true;
        }
      } else if (there && entry.held !== ALREADY) {
        await this.change(profileId, id, { held: ALREADY });
        return true;
      }
      // Sign-out or removal can finish while the pod is being checked.
      const claimed = await this.change(profileId, id, {
        unsure: true,
        held: undefined,
        note: undefined,
      });
      if (!claimed) return true;
      writing = true;
      await this.deps.save(profileId, entry.webId, item);
      await this.change(profileId, id, null);
      return true;
    } catch (error) {
      const code = saveErrorCode(error);
      if (!writing) {
        // It was only looked for, so what is known about the item stands.
        if (!entry.held)
          await this.change(profileId, id, {
            note: code === 'offline' || code === 'signed-out' ? undefined : saveErrorMessage(error),
          });
        return !STOP.has(code);
      }
      const again = TRY_AGAIN.has(code);
      const message =
        code === 'invalid' && entry.item.kind === 'event' && !entry.item.calendarUrl
          ? PICK_CALENDAR
          : code === 'offline'
            ? undefined
            : saveErrorMessage(error);
      await this.change(profileId, id, {
        unsure:
          code === 'unconfirmed' ||
          code === 'failed' ||
          code === 'unreachable' ||
          (entry.unsure && there !== false),
        held: again ? undefined : message,
        note: again && code !== 'signed-out' ? message : undefined,
      });
      return !STOP.has(code);
    } finally {
      this.current = undefined;
    }
  }

  /** Whether the page is in the pod; undefined when that could not be established. */
  private async look(
    profileId: string,
    item: SaveItem,
    webId: string,
    verify: boolean,
  ): Promise<boolean | 'confirmed' | undefined> {
    for (let i = 0; i < MAX_CHECKS; i++) {
      const reply = await this.deps.check(profileId, item, webId, verify);
      if (reply.saved) return reply.matches ? 'confirmed' : true;
      if (reply.checked) return false;
      if (reply.unreachable) throw new SaveError('offline');
      if (!reply.more) break;
    }
    return undefined;
  }
}

/** The item with its times on this computer's present clock, at the same instants. */
function here({ item, times }: Entry): SaveItem {
  if (item.kind !== 'event' || !times || times.zone === zone()) return item;
  const local = (instant?: string) => {
    if (!instant) return '';
    const date = new Date(instant);
    return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  return { ...item, start: local(times.start), end: local(times.end) };
}
