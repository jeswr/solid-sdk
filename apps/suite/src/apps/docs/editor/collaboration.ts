// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY GPT-6.3 Astra
import type { LogItem } from "@jeswr/y-solid";
import { YSolidProvider } from "@jeswr/y-solid/provider";
import { Doc, encodeStateAsUpdate } from "yjs";
import { LiveRoom } from "@/lib/live/room";
import type { Services } from "@/lib/live/services";
import { DocumentReplacedError } from "../lib/model/incarnation";
import {
  assertUpdateIdentities,
  type DocumentUpdateStore,
  InactiveLogError,
} from "../lib/model/update-store";

export {
  type LiveMode as CollabMode,
  liveServices as documentServices,
  type Services,
} from "@/lib/live/services";

/**
 * The SDK normally tolerates corrupt members and merges each pass during a
 * compaction race. Docs requires a complete, identity-checked pass before
 * applying anything. Stage the SDK's decoded items with their original ETags.
 */
function guardLog(
  provider: YSolidProvider,
  stop: AbortSignal,
  verify: () => Promise<void>,
  allowEmpty: boolean,
  instanceId?: string,
  written?: Set<string>,
) {
  const check = async () => {
    stop.throwIfAborted();
    await verify();
    stop.throwIfAborted();
  };
  const { store } = provider;
  const list = store.list.bind(store);
  const read = store.read.bind(store);
  let staged = new Map<string, LogItem>();
  store.list = async (signal = stop) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await check();
      const urls = await list(signal);
      if (!urls.length && !allowEmpty) continue;
      const items = new Map<string, LogItem>();
      let bytes = 0;
      let changed = staged.size !== urls.length;
      for (const url of urls) {
        stop.throwIfAborted();
        const cached = staged.get(url);
        if (!cached) changed = true;
        // Immutable members can be reused with their original validator.
        const outcome = cached ? { status: "ok" as const, item: cached } : await read(url, signal);
        if (outcome.status === "gone") break;
        if (outcome.status === "invalid") throw outcome.error;
        bytes += outcome.item.bytes;
        if (bytes > 256 * 1024 * 1024) throw Error("Document history is too large");
        items.set(url, outcome.item);
      }
      if (items.size !== urls.length) continue;
      if (changed)
        assertUpdateIdentities(
          Array.from(items.values(), (item) => item.update),
          instanceId,
        );
      await check();
      staged = items;
      if (urls.length) allowEmpty = false;
      return urls;
    }
    throw Error("The document's update log is incomplete");
  };
  store.read = async (url) => {
    const item = staged.get(url);
    if (!item) throw Error("The document history changed during the read");
    return { status: "ok", item };
  };
  for (const op of ["append", "writeSnapshot"] as const) {
    const write = store[op].bind(store);
    store[op] = async (bytes, signal) => {
      await check();
      const url = await write(bytes, signal);
      written?.add(url);
      try {
        await check();
      } catch (error) {
        if (error instanceof InactiveLogError || error instanceof DocumentReplacedError) {
          // Remove a late append only after verifying its contents and validator.
          const current = await read(url).catch(() => null);
          if (
            current?.status === "ok" &&
            current.item.etag &&
            current.item.recognised &&
            current.item.update.length === bytes.length &&
            current.item.update.every((byte, index) => bytes[index] === byte)
          )
            await remove(url, current.item.etag).catch(() => {});
        }
        throw error;
      }
      allowEmpty = false;
      return url;
    };
  }
  const remove = store.remove.bind(store);
  store.remove = async (url, etag, signal) => {
    await check();
    return remove(url, etag, signal);
  };
}

/** The active update log and its document identity are checked before each merge. */
export class CollaborativeProvider extends LiveRoom {
  private compacting: Promise<{ url: string } | undefined> | undefined;
  constructor(
    doc: Doc,
    readonly store: DocumentUpdateStore,
    private readonly services: Services,
    private readonly check: () => Promise<void>,
    allowEmpty: boolean,
    private readonly instanceId: string | undefined,
    changed: () => void,
  ) {
    super({
      container: store.container,
      doc,
      services,
      changed,
      prepare: (provider, signal) =>
        guardLog(provider, signal, check, allowEmpty, instanceId, store.written),
      validate: (replica, update) => {
        const recorded = replica.getMap("document").get("instanceId");
        if (recorded !== undefined && instanceId !== undefined && recorded !== instanceId)
          throw Error("The update log belongs to a different document");
        assertUpdateIdentities([update], instanceId);
      },
    });
  }
  compact() {
    this.compacting ??= this.compactLog().finally(() => {
      this.compacting = undefined;
    });
    return this.compacting;
  }
  private async compactLog() {
    await this.flush();
    if (this.destroyed) return;
    // The SDK's compact() marks unseen members known without relaying them.
    // Fold on an isolated log reader so the normal live sync below forwards
    // any log-only edits to peers, including appends racing this pass.
    const url =
      this.provider.mode === "live" ? await this.compactLiveLog() : await this.provider.compact();
    await this.sync();
    return url ? { url } : undefined;
  }
  private async compactLiveLog() {
    const doc = new Doc();
    const reader = new YSolidProvider({
      storage: this.services.storage,
      container: this.store.container,
      doc,
      mode: "log",
      connect: false,
      compaction: false,
    });
    const close = () => void reader.destroy({ flush: false });
    this.stop.signal.addEventListener("abort", close, { once: true });
    try {
      guardLog(reader, this.stop.signal, this.check, false, this.instanceId, this.store.written);
      return await reader.compact();
    } finally {
      this.stop.signal.removeEventListener("abort", close);
      await reader.destroy({ flush: false });
      doc.destroy();
    }
  }
  async persistFullState() {
    return {
      url: await this.provider.store.append(encodeStateAsUpdate(this.doc), this.stop.signal),
    };
  }
}
