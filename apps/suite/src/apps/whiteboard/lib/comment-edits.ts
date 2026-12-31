// AUTHORED-BY GPT-6.3 Astra
/**
 * Commenters may append, including to a board with nobody else present. A
 * WebID in a post is only a claim. Instead, the original message carries a
 * public key in its opaque id. Only the holder can sign a replacement for
 * those exact words on that board. This proves continuity, never identity.
 */
import type { Scene } from "@jeswr/excalidraw-scene";
import { mapConcurrent } from "@/lib/parallel";
import {
  type BoardMessage,
  COMMENT_PROOF as fields,
  isRemoval,
  MAX_COMMENT,
  REMOVAL_TEXT,
  type Remark,
  sameOrigin,
  threadsOf,
  type VerifiedChanges,
  withdrawn,
} from "./comments";

const keyType = { name: "ECDSA", namedCurve: "P-256" };
const signature = { name: "ECDSA", hash: "SHA-256" };
const encoded = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const decoded = (value: string) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const bytes = (...fields: string[]) => new TextEncoder().encode(JSON.stringify(fields));
const digest = async (...fields: string[]) =>
  encoded(await crypto.subtle.digest("SHA-256", bytes(...fields)));
const fingerprint = ({ id, by, at, text }: BoardMessage) => digest(id, by, at, text);
const payload = (folder: string, thread: string, prefix: string, m: Omit<BoardMessage, "id">) =>
  bytes("whiteboard-comment-v1", folder, thread, prefix, m.by, m.at, m.text);

/** One key per account and board. A read-write transaction makes two new tabs
 * agree on a key. The database contains neither addresses nor comment text. */
async function onDevice(scope: string, fresh: CryptoKeyPair): Promise<CryptoKeyPair> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opened = indexedDB.open("suite-whiteboard-comment-keys", 1);
    let blocked = false;
    opened.onblocked = () => {
      blocked = true;
      reject(new Error("Storage is busy"));
    };
    opened.onupgradeneeded = () => opened.result.createObjectStore("keys");
    opened.onerror = () => reject(opened.error);
    opened.onsuccess = () => (blocked ? opened.result.close() : resolve(opened.result));
  });
  try {
    return await new Promise<CryptoKeyPair>((resolve, reject) => {
      const tx = db.transaction("keys", "readwrite");
      const store = tx.objectStore("keys");
      const read = store.get(scope);
      read.onsuccess = () => {
        if (!read.result) {
          try {
            store.add(fresh, scope);
          } catch {
            tx.abort();
          }
        }
      };
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(read.result ?? fresh);
    });
  } finally {
    db.close();
  }
}

async function valid(key: CryptoKey, folder: string, thread: string, m: BoardMessage) {
  const prefix = m.id.slice(0, -87);
  const proof = m.id.slice(-86);
  const value = decoded(proof);
  return (
    encoded(value.buffer) === proof &&
    crypto.subtle.verify(signature, key, value, payload(folder, thread, prefix, m))
  );
}

export interface CommentAuthor {
  persistent: boolean;
  owns(thread: string, message: BoardMessage): Promise<boolean>;
  write(thread: string, text: string | null, previous?: BoardMessage): Promise<BoardMessage>;
}

/** Without Web Crypto a reader can still post a regular comment. With blocked
 * storage the key only lasts for the open board. */
export async function commentAuthor(folder: string, by: string): Promise<CommentAuthor | null> {
  try {
    const fresh = await crypto.subtle.generateKey(keyType, false, ["sign", "verify"]);
    const pair = await onDevice(await digest(folder, by), fresh).catch(() => null);
    const { publicKey, privateKey } = pair ?? fresh;
    const key = encoded(await crypto.subtle.exportKey("raw", publicKey));
    const owns = async (thread: string, message: BoardMessage) =>
      message.by === by &&
      fields.exec(message.id)?.[2] === key &&
      !message.id.startsWith("wb1d.") &&
      valid(publicKey, folder, thread, message).catch(() => false);
    return {
      persistent: !!pair,
      owns,
      async write(thread, text, previous) {
        if (previous && !(await owns(thread, previous)))
          throw new Error("This comment can’t be changed here.");
        const kind = previous ? (text === null ? "d" : "e") : "p";
        const token = previous
          ? await fingerprint(previous)
          : encoded(crypto.getRandomValues(new Uint8Array(32)).buffer);
        const prefix = `wb1${kind}.${key}.${token}`;
        const m = {
          by,
          at: previous?.at ?? new Date().toISOString(),
          text: text === null ? REMOVAL_TEXT : text.trim().slice(0, MAX_COMMENT),
        };
        const proof = await crypto.subtle.sign(
          signature,
          privateKey,
          payload(folder, thread, prefix, m),
        );
        return { ...m, id: `${prefix}.${encoded(proof)}` };
      },
    };
  } catch {
    return null;
  }
}

/** An earlier editor copies all signed ids and their words into the board as
 * ordinary replies. Recover the reference from the signed fingerprint. Only
 * messages with the same key and time can belong to one chain. */
async function copiedChanges(scene: Scene): Promise<Remark[]> {
  const results: Remark[] = [];
  const retired = withdrawn(scene);
  for (const { messages, ...place } of threadsOf(scene)) {
    // A stale writer may reintroduce an earlier post after its amendment
    // file has been collected. Recheck its signature before retiring it.
    for (const message of messages)
      if (retired.has(message.id))
        results.push({ place, message, replaces: message.id, name: "", begins: false });
    if (messages.length < 2 || !messages.some((m) => /^wb1[ed]\./.test(m.id))) continue;
    const signed = messages.filter((m) => fields.test(m.id));
    const dates = new Set<string>();
    const repeated = new Set<string>();
    for (const m of signed) {
      if (dates.has(m.at)) repeated.add(m.at);
      dates.add(m.at);
    }
    const candidates = signed.filter((m) => repeated.has(m.at));
    const lookup = new Map(
      await mapConcurrent(candidates, async (m) => [await fingerprint(m), m.id] as const, 4),
    );
    for (const message of candidates) {
      const replaces = lookup.get(message.id.split(".")[2] as string);
      if (replaces) results.push({ place, message, replaces, name: "", begins: false });
    }
  }
  return results;
}

/** Verify changes in this bounded batch. Include posts from the same batch,
 * since the owner may have been away for the whole exchange. */
export async function checkChanges(
  folder: string,
  scene: Scene,
  remarks: readonly Remark[],
): Promise<VerifiedChanges> {
  const verified = new Map<Remark, { before: BoardMessage | null; remove: boolean }>();
  const changes = [
    ...remarks.filter((item) => item.replaces),
    ...(await copiedChanges(scene).catch(() => [])),
  ];
  if (!changes.length) return verified;
  const wanted = new Set(changes.map(({ replaces }) => replaces));
  const originals = new Map<string, BoardMessage>();
  const keyOf = (thread: string, id: string) => JSON.stringify([thread, id]);
  const threads = new Map(threadsOf(scene).map((t) => [t.id, t.messages]));
  for (const thread of threadsOf(scene))
    for (const m of thread.messages) if (wanted.has(m.id)) originals.set(keyOf(thread.id, m.id), m);
  for (const { place, message } of remarks) {
    const key = keyOf(place.id, message.id);
    if (wanted.has(message.id) && !originals.has(key)) originals.set(key, message);
  }
  await mapConcurrent(
    changes,
    async (item) => {
      const { place, message, replaces } = item;
      const id = replaces as string;
      const before = originals.get(keyOf(place.id, id));
      const parts = fields.exec(message.id);
      const retired = !item.name && message.id === id;
      if (!parts || (!retired && parts[1] === "p")) return;
      const key = parts[2] as string;
      if (fields.exec(id)?.[2] !== key) return;
      try {
        if (!retired && before) {
          if (
            before.by !== message.by ||
            before.at !== message.at ||
            parts[3] !== (await fingerprint(before))
          )
            return;
        } else if (!retired && !threads.get(place.id)?.some((m) => sameOrigin(m, message))) return;
        const publicKey = await crypto.subtle.importKey("raw", decoded(key), keyType, false, [
          "verify",
        ]);
        if (
          (await valid(publicKey, folder, place.id, message)) &&
          (retired || !before || (await valid(publicKey, folder, place.id, before)))
        )
          verified.set(item, { before: before ?? null, remove: retired || isRemoval(item) });
      } catch {
        // A malformed key or unavailable verifier never grants permission to change a message.
      }
    },
    4,
  );
  return verified;
}
