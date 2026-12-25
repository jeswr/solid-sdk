// AUTHORED-BY Codex GPT-6.1-Sol
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import {
  CHAT_READ_PREFERENCE_KEY,
  CHAT_SETTINGS_KEY,
  ChatIoError,
  type ChatSettings,
  changeRoomSetting,
  markRoomRead,
  parseChatSettings,
  type ReadPreferences,
  readPreferencesSchema,
  roomContainer,
  strongEtag,
  unmarkRoomRead,
} from "../model";

type Document = Record<string, unknown>;
/** Both parts of the file, as last read or written. */
export interface ChatPreferences {
  read: ReadPreferences;
  settings: ChatSettings;
}
/** Interim account-scoped JSON transport; replace this module when preferences ships. */
export class PreferencesStore {
  readonly url: string;
  private readonly fetch: typeof globalThis.fetch;
  private known: ChatPreferences | undefined;
  /** A read that started before a write finished says nothing about what was written. */
  private writes = 0;
  private readonly listeners = new Set<() => void>();
  constructor(fetch: typeof globalThis.fetch, storage: string) {
    const base = roomContainer(storage);
    this.url = `${base}settings/chat-preferences.json`;
    this.fetch = createPodScopedFetch(base, { fetch: refuseRedirects(fetch), maxRedirects: 0 });
  }
  /** What the last read or write found, so that showing it takes no request of its own. */
  snapshot = (): ChatPreferences | undefined => this.known;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private learn(document: Document): void {
    const next = {
      read: readPreferencesSchema.parse(document[CHAT_READ_PREFERENCE_KEY]),
      settings: parseChatSettings(document[CHAT_SETTINGS_KEY]),
    };
    if (JSON.stringify(next) === JSON.stringify(this.known)) return;
    this.known = next;
    for (const listener of [...this.listeners]) listener();
  }
  private async load(): Promise<{ document: Document; etag: string | null }> {
    const { writes } = this;
    const response = await this.fetch(this.url);
    if (response.status !== 404 && !response.ok)
      throw new ChatIoError(response.status, response.headers.get("etag"));
    const document: Document =
      response.status === 404 ? { [CHAT_READ_PREFERENCE_KEY]: [] } : await response.json();
    // Checked before anything is written back.
    readPreferencesSchema.parse(document[CHAT_READ_PREFERENCE_KEY]);
    const etag = response.status === 404 ? null : strongEtag(response.headers.get("etag"));
    if (writes === this.writes) this.learn(document);
    return { document, etag };
  }
  private async save(document: Document, etag: string | null): Promise<void> {
    const response = await this.fetch(this.url, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        ...(etag === null ? { "if-none-match": "*" } : { "if-match": strongEtag(etag) }),
      },
      body: JSON.stringify(document),
    });
    if (!response.ok) throw new ChatIoError(response.status, response.headers.get("etag"));
    this.writes++;
    this.learn(document);
  }
  /** One change to the file as it is now, made again once if another device got there first. */
  private async change(update: (document: Document) => Document): Promise<void> {
    const attempt = async () => {
      const { document, etag } = await this.load();
      await this.save(update(document), etag);
    };
    try {
      await attempt();
    } catch (error) {
      if (!(error instanceof ChatIoError && error.status === 412)) throw error;
      await attempt();
    }
  }
  async read(): Promise<{ data: ReadPreferences; etag: string | null }> {
    const { document, etag } = await this.load();
    return { data: readPreferencesSchema.parse(document[CHAT_READ_PREFERENCE_KEY]), etag };
  }
  /** Replaces the whole file; `markRead` and `changeSettings` keep what else it holds. */
  async write(data: ReadPreferences, etag: string | null): Promise<void> {
    await this.save({ [CHAT_READ_PREFERENCE_KEY]: readPreferencesSchema.parse(data) }, etag);
  }
  async markRead(room: string, at: Date): Promise<ReadPreferences> {
    let data: ReadPreferences = [];
    await this.change((document) => {
      data = markRoomRead(
        readPreferencesSchema.parse(document[CHAT_READ_PREFERENCE_KEY]),
        room,
        at,
      );
      const settings = parseChatSettings(document[CHAT_SETTINGS_KEY]);
      const marked = settings.rooms.some(
        (entry) => entry.unread && entry.roomId === roomContainer(room),
      );
      return {
        ...document,
        [CHAT_READ_PREFERENCE_KEY]: data,
        // Reading it is what "Mark as unread" was waiting for.
        ...(marked && { [CHAT_SETTINGS_KEY]: changeRoomSetting(settings, room, "unread", false) }),
      };
    });
    return data;
  }
  /** Undoes `markRead(room, at)`: back to `before`, and marked as unread again if it was. */
  async unmarkRead(room: string, at: Date, before: number | null, marked: boolean): Promise<void> {
    await this.change((document) => ({
      ...document,
      [CHAT_READ_PREFERENCE_KEY]: unmarkRoomRead(
        readPreferencesSchema.parse(document[CHAT_READ_PREFERENCE_KEY]),
        room,
        at,
        before,
      ),
      ...(marked && {
        [CHAT_SETTINGS_KEY]: changeRoomSetting(
          parseChatSettings(document[CHAT_SETTINGS_KEY]),
          room,
          "unread",
          true,
        ),
      }),
    }));
  }
  async changeSettings(update: (settings: ChatSettings) => ChatSettings): Promise<void> {
    await this.change((document) => ({
      ...document,
      [CHAT_SETTINGS_KEY]: update(parseChatSettings(document[CHAT_SETTINGS_KEY])),
    }));
  }
}
