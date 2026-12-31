// AUTHORED-BY GPT-6.3 Astra
import type { DeviceStorage } from "@/lib/session/device-storage";
import type { PodSession } from "@/lib/session/pod-session";

/** The old device setting, shared by this person's mail accounts on one pod. */
export const SIGNATURE_PREFIX = "suite.mail.signature.v1.";
export const SIGNATURE_COPY = "suite.mail.signature.copy.v1.";
export const SIGNATURE_PENDING = "suite.mail.signature.pending.v1.";

type Owner = Pick<PodSession, "webId" | "storageUrl">;
const signatureKey = ({ webId, storageUrl }: Owner) =>
  `${SIGNATURE_PREFIX}${webId}\u0000${storageUrl}`;

export function readSignature(owner: Owner): string {
  try {
    return localStorage.getItem(signatureKey(owner)) ?? "";
  } catch {
    return ""; /* Private browsing may block storage. */
  }
}

export function saveSignature(owner: Owner, signature: string): boolean {
  try {
    if (signature.trim()) localStorage.setItem(signatureKey(owner), signature);
    else localStorage.removeItem(signatureKey(owner));
    return true;
  } catch {
    return false;
  }
}

export interface SignatureRecord {
  key: string;
  text: string;
  /** Strong ETag, null for a missing signature, omitted for an unknown version. */
  version?: string | null | undefined;
  /** Previously the base text. On a migration claim this holds the mailbox settings URL. */
  base?: string | null;
  /** Editing a long signature may outlive the version of it on the pod. */
  limit?: number;
}

export function readRecord(key: string, storage?: DeviceStorage): SignatureRecord | undefined {
  try {
    const value = JSON.parse((storage ?? localStorage).getItem(key) ?? "null");
    if (value?.key === key && typeof value.text === "string") {
      // Earlier drafts recorded an absent signature as a null base.
      if (value.base === null) value.version = null;
      return value;
    }
  } catch {
    /* Storage is optional. */
  }
  return undefined;
}

export function keep(record: SignatureRecord) {
  try {
    localStorage.setItem(record.key, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string, text: string) {
  try {
    if (readRecord(key)?.text === text) localStorage.removeItem(key);
  } catch {
    /* Reconcile again on the next read. */
  }
}

/** Only a two-part key can be the claim on an unsent device signature.
 * Keep it for exactly as long as the original text, including across sign-out. */
export function clearSignatureCopy(storage: DeviceStorage, key: string) {
  const parts: unknown = JSON.parse(key.slice(SIGNATURE_COPY.length));
  if (Array.isArray(parts) && parts.length === 2) {
    const [webId, storageUrl] = parts;
    if (readRecord(key, storage)?.text === storage.getItem(signatureKey({ webId, storageUrl })))
      return;
  }
  storage.removeItem(key);
}

/** An edit saved by an older tab may still contain the previous pod text. */
export function compactSignatureDraft(storage: DeviceStorage, key: string) {
  const record = readRecord(key, storage);
  if (record && typeof record.base === "string") {
    delete record.base;
    storage.setItem(key, JSON.stringify(record));
  }
}

/** The original single slot and each editor's own slot in this exact mailbox. */
export function pendingSignatures(scope: string): SignatureRecord[] {
  const shared = SIGNATURE_PENDING + scope;
  const prefix = `${shared.slice(0, -1)},`;
  const drafts: SignatureRecord[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key && (key === shared || key.startsWith(prefix))) {
        const draft = readRecord(key);
        if (draft) drafts.push(draft);
      }
    }
  } catch {
    /* A blocked browser can still save to the pod. */
  }
  return drafts;
}
