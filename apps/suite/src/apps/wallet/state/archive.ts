// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { WalletRecord } from "@jeswr/solid-wallet";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** A file name can be reused. Keep no name, number or address of the card in the preference. */
export function archiveId(key: string, item: Pick<WalletRecord, "url" | "created">): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([key, item.url, item.created]))));
}

function read(key: string): Set<string> {
  const text = localStorage.getItem(key);
  if (text) {
    const ids: unknown = JSON.parse(text);
    if (Array.isArray(ids))
      return new Set(ids.filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)));
  }
  return new Set();
}

export function readArchive(key: string): ReadonlySet<string> {
  try {
    return read(key);
  } catch {
    // When there is no usable preference, show every card.
    return new Set();
  }
}

/** Re-read to include changes another tab made since this card was opened. */
export function setArchived(
  key: string,
  id: string,
  archived: boolean,
): ReadonlySet<string> | undefined {
  try {
    const ids = read(key);
    if (archived) ids.add(id);
    else ids.delete(id);
    if (ids.size) localStorage.setItem(key, JSON.stringify([...ids]));
    else localStorage.removeItem(key);
    return ids;
  } catch {
    return undefined;
  }
}
