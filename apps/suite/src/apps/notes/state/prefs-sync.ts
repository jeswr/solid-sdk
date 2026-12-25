// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { Store } from "n3";
import { containerExists } from "@/lib/existing-container";
import { changeTouches, reloadOnChange } from "@/lib/pod-reloads";
import { PrivateContainerError } from "@/lib/private-container-error";
import type { PodSession } from "@/lib/session/types";
import { reopenDelay } from "@/shell/sync/opening";
import { ResourceWriteError } from "../../docs/lib/model/errors";
import { readRdf, writeRdf } from "../../docs/lib/model/rdf-io";
import { isNetworkFailure, markUnreachable } from "../lib/offline/snapshot";
import {
  adoptChanges,
  type NoteLook,
  reconcile,
  recordChanges,
  sameLooks,
  settleChanges,
  someSettled,
} from "../lib/prefs/changes";
import { LOOKS_PATH, looksPrefixes, readLooks, withLooks } from "../lib/prefs/file";
import { loadChanges, loadPreferences, saveChanges, savePreferences } from "./prefs-device";

/** Changes made in quick succession go to the pod together. */
export const SAVE_DELAY = 1000;
/** How often one save starts again because the document changed meanwhile. */
const ATTEMPTS = 4;
/** What a browser still sends for a page that has gone. */
const KEEPALIVE_BYTES = 60_000;

interface Known {
  dataset: DatasetCore;
  etag: string | null;
  looks: Map<string, NoteLook>;
  /** The document is not there yet. */
  missing?: boolean;
}

/** Worth another try by itself: no answer, or one that says the pod is busy. */
function passing(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return (
    isNetworkFailure(error) ||
    error instanceof PrivateContainerError ||
    (status !== undefined && (status >= 500 || status === 408 || status === 429))
  );
}

/**
 * Keep the pins, colours and order of cards on this device the same as in the person's own pod:
 * one document, read once when Notes opens (nothing waits for it) and when the pod changes, and
 * written shortly after a change. Changes that can't be sent stay recorded on this device
 * (`loadChanges`) and go out when the pod answers, or the next time Notes opens here.
 */
export function syncLooks(session: PodSession) {
  const { webId, storageUrl: root } = session;
  const url = new URL(LOOKS_PATH, root).href;
  const send = markUnreachable(session.fetch);
  let known: Known | undefined;
  let stopped = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let work = Promise.resolve();

  /**
   * The document as it is now. Another window, or Notes as it was open before, may save a change
   * during the read. The answer can be older than that save, while the change no longer counts as
   * unsent and would be undone here, so the document is then read again.
   */
  async function read(): Promise<Known> {
    for (;;) {
      const prefs = loadPreferences(webId);
      const unsent = loadChanges(webId, root);
      const answer = await readOnce();
      // With what was changed and saved while the answer was on its way.
      const expected = recordChanges(unsent, prefs, loadPreferences(webId), root, 1);
      if (!someSettled(expected, loadChanges(webId, root))) return answer;
    }
  }

  async function readOnce(): Promise<Known> {
    known = undefined;
    try {
      const { dataset, etag } = await readRdf(url, send);
      known = { dataset, etag, looks: readLooks(dataset, url) };
    } catch (error) {
      if (!(error instanceof RdfFetchError && (error.status === 404 || error.status === 410)))
        throw error;
      known = { dataset: new Store(), etag: null, looks: new Map(), missing: true };
    }
    return known;
  }

  /** The folder is the owner's alone, made so if it is new; it is never written to otherwise. */
  async function ownFolder(create: boolean): Promise<void> {
    const { ownerOnlyContainers } = await import("@/lib/private-container");
    const folders = ownerOnlyContainers(session, "settings");
    if (!create) return folders.beforeWrite(url);
    const folder = new URL(".", url).href;
    const made = await send(folder, {
      method: "PUT",
      redirect: "error",
      headers: {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    if (!made.ok && !containerExists(made)) throw new ResourceWriteError(folder, made.status);
    await folders.require(folder, made.ok);
  }

  async function write(current: Known, dataset: Store): Promise<string | null> {
    await ownFolder(!!current.missing);
    const { etag } = await writeRdf(url, dataset, {
      ...(current.missing ? { createOnly: true } : { etag: current.etag }),
      prefixes: looksPrefixes(url),
      fetchImpl: (input, init) => {
        const small = new TextEncoder().encode(String(init?.body)).byteLength <= KEEPALIVE_BYTES;
        return send(input, { ...init, ...(small ? { keepalive: true } : {}) });
      },
    });
    return etag;
  }

  async function bringTogether(fresh: boolean): Promise<void> {
    let current = known && !fresh ? known : await read();
    for (let attempt = 1; ; ) {
      const local = loadPreferences(webId);
      const changes = loadChanges(webId, root);
      const { prefs, updates } = reconcile(
        local,
        // A document that is gone was not emptied by anyone: this device's copy fills a new one.
        current.missing ? new Map([...adoptChanges(local, root), ...changes]) : changes,
        current.looks,
        root,
        Date.now(),
      );
      if (!sameLooks(local, prefs)) savePreferences(webId, prefs);
      const settle = () => {
        if (changes.size)
          saveChanges(webId, root, settleChanges(loadChanges(webId, root), changes));
      };
      if (!updates.size) return settle();
      const dataset = withLooks(current.dataset, url, updates);
      let etag: string | null;
      try {
        etag = await write(current, dataset);
      } catch (error) {
        // Whatever happened to the document, the next look at it starts from the pod.
        known = undefined;
        if (!(error instanceof ResourceWriteError && error.status === 412) || attempt === ATTEMPTS)
          throw error;
        attempt++;
        current = await read();
        continue;
      }
      settle();
      if (etag !== null) {
        known = { dataset, etag, looks: readLooks(dataset, url) };
        return;
      }
      // Some servers (Community Solid Server) name no version in their answer. It is asked for
      // now, so that the next change can be sent at once, also from a page that is closing.
      current = await read();
    }
  }

  function run(fresh: boolean): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    work = work
      .then(() => bringTogether(fresh))
      .then(
        () => {
          failures = 0;
        },
        (error) => {
          if (!stopped && timer === undefined && passing(error))
            timer = setTimeout(() => void run(false), reopenDelay(++failures));
        },
      );
    return work;
  }
  const flush = () => {
    if (loadChanges(webId, root).size) void run(false);
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") flush();
  };
  const onOnline = () => void run(false);
  addEventListener("pagehide", flush);
  addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onHidden);
  void run(true);
  const unsubscribe = reloadOnChange(
    session,
    () => run(true),
    (changed) => changeTouches(changed, [url]),
  );

  return {
    /** When the pod's copy of how a note looks was last changed, as far as is known here. */
    seen: (note: string) => known?.looks.get(note)?.modified ?? 0,
    /** A person changed something: it is in `loadChanges`, and goes to the pod shortly. */
    changed() {
      clearTimeout(timer);
      timer = setTimeout(() => void run(false), SAVE_DELAY);
      // Asked now, so that nothing is left to ask when the page closes before the save.
      if (known && !known.missing) ownFolder(false).catch(() => {});
    },
    /** Notes was closed, or the account changed. What was not sent goes out while it still can. */
    stop() {
      flush();
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      removeEventListener("pagehide", flush);
      removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onHidden);
    },
  };
}
