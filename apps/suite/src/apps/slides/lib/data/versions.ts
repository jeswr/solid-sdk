// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { type Deck, type DeckRepository, parseDeck, type StoredDeck } from "@jeswr/solid-slides";
import type { PodSession } from "@/lib/session/pod-session";
import type { FileVersion } from "../../../drive/lib/versions";

export type DeckVersion = FileVersion;
/** While someone keeps working, a new version is kept about this often. */
export const VERSION_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Earlier versions of the presentations in this account's own collection. They are copies of the
 * file, readable by the owner alone, in the layout Drive uses for its files' versions.
 */
export class DeckVersions {
  /** Set while the page is going away, when there is time for one request only. */
  leaving = false;
  /** When each presentation last had a version kept, by this window. */
  private readonly kept = new Map<string, number>();
  private readonly waiting = new Set<Promise<unknown>>();
  constructor(
    private readonly session: PodSession,
    private readonly container: string,
    private readonly now: () => number = Date.now,
  ) {}
  /** Drive's file operations load only once there is something to keep or show. */
  private async drive() {
    const [{ createSolidDriveClient }, versions] = await Promise.all([
      import("../../../drive/lib/client/client"),
      import("../../../drive/lib/versions"),
    ]);
    const { session } = this;
    const client = createSolidDriveClient({
      storageUrl: session.storageUrl,
      webId: session.webId,
      fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
    });
    return { client, versions };
  }
  /** Whether earlier versions of this presentation are kept at all. */
  covers(url: string): boolean {
    return url.startsWith(this.container) && !url.slice(this.container.length).includes("/");
  }
  /**
   * Keeps what the pod holds now, unless that was done a moment ago. Resolves once the content has
   * been read, so the caller may replace the file; storing the copy goes on behind it, once
   * `after` has settled. `now` waits for the copy too, and fails if it couldn't be made.
   */
  async keep(
    url: string,
    { now = false, after }: { now?: boolean; after?: Promise<unknown> } = {},
  ): Promise<void> {
    if (!this.covers(url)) return;
    const time = this.now();
    const before = this.kept.get(url);
    if (!now && before !== undefined && time - before < VERSION_INTERVAL_MS) return;
    this.kept.set(url, time);
    const store = async () => {
      const { client, versions } = await this.drive();
      const captured = await client.readVersion(url);
      return () =>
        versions.saveAppVersion(client, this.container, url, {
          webId: this.session.webId,
          now: this.now,
          captured,
        });
    };
    try {
      const save = await store();
      if (now) await save();
      else this.behind(url, Promise.resolve(after).then(save, save));
    } catch (error) {
      this.kept.delete(url);
      // Saving what someone wrote matters more than keeping the version before it.
      if (now) throw error;
    }
  }
  private behind(url: string, work: Promise<unknown>) {
    const settled = work
      .catch((error: unknown) => {
        console.warn("Slides couldn't keep an earlier version", url, error);
        // The next save tries again.
        this.kept.delete(url);
      })
      .finally(() => this.waiting.delete(settled));
    this.waiting.add(settled);
  }
  /** A presentation made just now has nothing before it worth keeping yet. */
  started(url: string) {
    this.kept.set(url, this.now());
  }
  /** Newest first. */
  async list(url: string): Promise<DeckVersion[]> {
    await Promise.all(this.waiting);
    const { client, versions } = await this.drive();
    return versions.listAppVersions(client, this.container, url);
  }
  /** The presentation as it was. */
  async open(url: string, version: DeckVersion): Promise<Deck> {
    const { client } = await this.drive();
    const copy = await client.readVersion(version.url);
    const deck = parseDeck(
      url,
      await parseRdf(await copy.body.text(), version.contentType ?? "text/turtle", {
        baseIRI: url,
      }),
    );
    if (!deck) throw new Error("This version can't be opened");
    return deck;
  }
}

/** The repository as the editor uses it: what a save replaces is kept as an earlier version. */
export function keepingVersions(
  repository: DeckRepository,
  versions: DeckVersions,
): DeckRepository {
  return Object.create(repository, {
    create: {
      value: async (...args: Parameters<DeckRepository["create"]>) => {
        const created = await repository.create(...args);
        versions.started(created.url);
        return created;
      },
    },
    save: {
      value: async (current: StoredDeck, deck: Deck, keepalive = false) => {
        // A tab that is only hidden lives on, and what it saves is often the visit's first change.
        if (keepalive && versions.leaving) return repository.save(current, deck, keepalive);
        // A server may count the save as a change to the folder that the copy is being put in, so
        // the copy waits its turn.
        let saved!: () => void;
        const after = new Promise<void>((resolve) => {
          saved = resolve;
        });
        await versions.keep(current.url, { after });
        try {
          return await repository.save(current, deck, keepalive);
        } finally {
          saved();
        }
      },
    },
  });
}
