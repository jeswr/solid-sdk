// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { MailProfile } from "@jeswr/solid-mail";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { appFolder } from "@/lib/app-folder";
import { PrivateContainerError } from "@/lib/private-container-error";
import { deviceWritesEnded } from "@/lib/session/device-storage";
import { registerOpenCopy, signedOutHere } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { isForbidden, type MailClient, mailErrorMessage } from "../lib/client";
import {
  hasStoredValue,
  type LoadedMail,
  MailError,
  mailHttpError,
  settingsDocument,
} from "../lib/model";
import {
  keep,
  pendingSignatures,
  readRecord,
  readSignature,
  remove,
  SIGNATURE_COPY,
  SIGNATURE_PENDING,
  type SignatureRecord,
  saveSignature,
} from "./signature-storage";

export { readSignature, SIGNATURE_PREFIX, saveSignature } from "./signature-storage";
/** A longer one would crowd the message out of the link that hands it to an email app. */
export const MAX_SIGNATURE = 500;
/** The line that mail apps put between a message and its signature. */
const SEPARATOR = "\n\n-- \n";

/** What a new message opens with: the signature, and under it what is quoted. */
export const signed = (signature: string, quoted = "") =>
  signature.trim() ? `${SEPARATOR}${signature.trim()}${quoted}` : quoted;
/** Where the writing goes on in a saved draft: above its signature, or at its end. */
export function writingEnd(text: string): number {
  const at = text.lastIndexOf(SEPARATOR);
  return at < 0 ? text.length : at;
}

interface SignatureState {
  text: string;
  conflict?: string | null;
  error?: string;
  status: string;
}
// Each settings document is beneath the strictly private Mail folder. An existing account
// folder or settings document can have a rule of its own. Never change those rules to save.
async function prepareSettings(session: PodSession, url: string, exists: boolean) {
  if (session.mode === "demo") return;
  const root = new URL(".", url).href;
  for (const folder of [appFolder(session, "mail"), appFolder(session, "mail", root)]) {
    const failed = await folder.prepare();
    if (failed) throw mailHttpError(failed.status);
  }
  const { readAudience } = await import("@/lib/folder-access");
  const audience = await readAudience(session, exists ? url : root);
  if (audience.state !== "private")
    throw new PrivateContainerError(
      "Mail",
      audience.state === "wider"
        ? "Other people can read your mail settings. Make them private before saving."
        : undefined,
    );
}

class UnreadableSignature extends Error {}
function signatureOf(doc: LoadedMail) {
  const settings = doc.mailbox.settings(doc.url);
  const value = settings.signature;
  if (value === undefined && hasStoredValue(settings, MailProfile.signature))
    throw new UnreadableSignature();
  return value ?? null;
}
const versionOf = (doc: LoadedMail, text: string | null) =>
  text === null ? null : isStrongEtag(doc.etag) ? doc.etag : undefined;
const deviceStatus = (saved: boolean) =>
  saved
    ? "Saved on this device"
    : "This browser doesn't let Mail keep a signature on this device. Stay here until it saves.";
const signatureLimit = (value: string | null) =>
  Math.min(2000, Math.max(MAX_SIGNATURE, Array.from(value ?? "").length));

function problem(error: unknown) {
  if (error instanceof UnreadableSignature)
    return "Mail can't read this signature. Your pod copy is unchanged.";
  if (isForbidden(error)) return "You don't have access to your mail settings.";
  if (error instanceof PrivateContainerError || error instanceof MailError)
    return mailErrorMessage(error);
  return "Couldn't reach your mail settings. Try again.";
}

/** Each editor saves in its own slot. Only the version of the base travels with an edit. */
export class SignatureSync {
  readonly url: string;
  private readonly pending: string;
  private readonly waiting: SignatureRecord[];
  private draft: SignatureRecord | undefined;
  private readonly copy: string;
  private readonly claim: string;
  private legacy: string;
  private base: string | null | undefined;
  private version: SignatureRecord["version"];
  private conflictVersion: SignatureRecord["version"];
  private allowance: number;
  private dirty: boolean;
  private listeners = new Set<() => void>();
  private running: Promise<void> | undefined;
  private timer?: ReturnType<typeof setTimeout>;
  state: SignatureState;

  constructor(
    readonly client: MailClient,
    readonly owner: PodSession,
    readonly account: string,
    migrate = true,
  ) {
    this.url = settingsDocument(client.root(account));
    const identity = [owner.webId, owner.storageUrl];
    const suffix = JSON.stringify([...identity, this.url]);
    this.pending = SIGNATURE_PENDING + JSON.stringify([...identity, this.url, crypto.randomUUID()]);
    this.copy = SIGNATURE_COPY + suffix;
    this.claim = SIGNATURE_COPY + JSON.stringify(identity);
    this.waiting = pendingSignatures(suffix);
    this.legacy = migrate ? this.legacyForAccount() : "";
    const copy = this.legacy ? undefined : readRecord(this.copy);
    this.base = copy?.text ?? null;
    this.version = copy ? copy.version : null;
    this.allowance = signatureLimit(this.base);
    this.dirty = !!this.legacy;
    const draft = this.waiting.shift();
    if (draft) this.resume(draft);
    this.state = {
      text: draft?.text ?? (this.legacy || this.base || ""),
      status: "Checking signature…",
    };
  }

  private resume(draft: SignatureRecord) {
    this.draft = draft;
    this.dirty = true;
    this.version = draft.version;
    this.base = this.version === null ? null : undefined;
    const limit = draft.limit;
    this.allowance =
      limit && Number.isSafeInteger(limit) && limit >= MAX_SIGNATURE && limit <= 2000
        ? limit
        : MAX_SIGNATURE;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.state;

  private show(state: SignatureState) {
    this.state = state;
    for (const notify of this.listeners) notify();
  }
  // A device used to have one signature. Keep migration with the first chosen account.
  private legacyForAccount() {
    const text = readSignature(this.owner);
    const claimed = readRecord(this.claim);
    return claimed?.text === text && claimed.base !== this.url ? "" : text;
  }
  // Two tabs may have opened before either account was ready. A different
  // account may since have taken the old text. Never discard a new edit here.
  private checkMigration() {
    if (!this.legacy || this.legacyForAccount() === this.legacy) return;
    const untouched = !this.draft && this.state.text === this.legacy;
    this.legacy = "";
    if (untouched) {
      this.dirty = false;
      this.show({ text: "", status: "Checking signature…" });
    }
  }
  private active() {
    return (
      this.owner.active?.() !== false &&
      !deviceWritesEnded(this.owner) &&
      !signedOutHere(this.owner.webId)
    );
  }
  get limit() {
    // Never shrink a value from another app. Validate by code point, not textarea.maxLength.
    return this.allowance;
  }
  get forComposer() {
    // The editor retains an over-limit paste for correction. An unsaved paste
    // must not crowd the message out of the link to the email app.
    return Array.from(this.state.text).length <= this.limit ? this.state.text : (this.base ?? "");
  }
  get pendingSave() {
    return this.dirty;
  }
  get needsWarning() {
    if (!this.dirty || (this.legacy && this.legacy === this.state.text)) return false;
    const pending = this.draft && readRecord(this.draft.key);
    return !pending || pending.text !== this.state.text || pending.version !== this.version;
  }
  edit(text: string) {
    if (!this.active()) return;
    this.dirty = true;
    const draft = { key: this.pending, text, version: this.version, limit: this.limit };
    const saved = keep(draft);
    if (saved) {
      // Copy a recovered edit to this editor before releasing its old slot.
      if (this.draft && this.draft.key !== this.pending) remove(this.draft.key, this.draft.text);
      this.draft = draft;
    }
    this.show({
      text,
      status: deviceStatus(saved),
      ...(this.state.conflict !== undefined ? { conflict: this.state.conflict } : {}),
    });
    clearTimeout(this.timer);
    if (this.state.conflict === undefined) this.timer = setTimeout(() => void this.sync(), 450);
  }
  private confirmed(text: string | null, version: SignatureRecord["version"]) {
    this.base = text;
    this.version = version;
    this.allowance = signatureLimit(text);
    this.dirty = false;
    if (text === null || !keep({ key: this.copy, text, version })) {
      try {
        localStorage.removeItem(this.copy);
      } catch {
        /* No cache. */
      }
    }
    // Never delete a newer edit from another tab.
    if (this.draft) remove(this.draft.key, this.draft.text);
    this.draft = undefined;
    if (this.legacy && this.legacyForAccount() === this.legacy) {
      saveSignature(this.owner, "");
      remove(this.claim, this.legacy);
      this.legacy = "";
    }
    // More than one tab may have closed offline. Reconcile each remaining
    // version against the confirmed one without losing either text.
    for (let entry = this.waiting.shift(); entry; entry = this.waiting.shift()) {
      const next = readRecord(entry.key);
      if (!next) continue;
      if (next.text === text) {
        remove(next.key, next.text);
        continue;
      }
      this.resume(next);
      this.conflictVersion = version;
      return this.show({ text: next.text, conflict: text, status: "" });
    }
    this.show({ text: text ?? "", status: text === null ? "" : "Saved" });
  }
  usePod = () => {
    if (this.active() && this.state.conflict !== undefined)
      this.confirmed(this.state.conflict, this.conflictVersion);
  };
  keepMine = () => {
    if (!this.active() || this.state.conflict === undefined) return;
    this.base = this.state.conflict;
    this.version = this.conflictVersion;
    this.show({ text: this.state.text, status: "Saving…" });
    this.edit(this.state.text);
    return this.sync();
  };
  sync = (): Promise<void> => {
    clearTimeout(this.timer);
    if (this.running)
      return this.running.then(() =>
        this.dirty && !this.state.error && this.state.conflict === undefined
          ? this.sync()
          : undefined,
      );
    this.running = this.update()
      .catch((error: unknown) => {
        if (this.active())
          this.show({
            text: this.state.text,
            status: this.dirty ? deviceStatus(!this.needsWarning) : "",
            error:
              !isForbidden(error) && globalThis.navigator?.onLine === false
                ? "You're offline. Try again when you're connected."
                : problem(error),
          });
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  };

  private async update() {
    if (!this.active()) return;
    this.checkMigration();
    if (this.legacy) keep({ key: this.claim, text: this.legacy, base: this.url });
    const { store } = this.client;
    const load = async () => {
      const doc = await store.load(this.url, true);
      if (doc.url !== this.url || doc.spare) throw new MailError("http", 0);
      return doc;
    };
    let doc = await load();
    if (!this.active()) return;
    this.checkMigration();
    const remote = signatureOf(doc);
    const version = versionOf(doc, remote);
    if (!this.dirty || remote === this.state.text) return this.confirmed(remote, version);
    const { text } = this.state;
    if (remote !== this.base && (version === undefined || version !== this.version)) {
      this.conflictVersion = version;
      return this.show({ text, status: "", conflict: remote });
    }
    if (Array.from(text).length > this.limit)
      return this.show({
        text,
        status: deviceStatus(!this.needsWarning),
        error: `Shorten your signature to ${this.limit} characters to save it.`,
      });
    this.show({ text, status: "Saving…" });
    await prepareSettings(this.owner, this.url, doc.exists);
    if (!this.active()) return;
    doc.mailbox.createSettings(this.url).signature = text;
    try {
      await store.saveVersion(doc);
      if (!this.active()) return;
      if (!doc.etag) doc = await load();
    } catch (error) {
      if (!(error instanceof MailError && error.code === "conflict")) throw error;
      doc = await load();
    }
    if (!this.active()) return;
    const current = signatureOf(doc);
    const savedVersion = versionOf(doc, current);
    if (current === this.state.text) return this.confirmed(current, savedVersion);
    if (current !== text) {
      this.conflictVersion = savedVersion;
      return this.show({ text: this.state.text, status: "", conflict: current });
    }
    // A keystroke landed while the earlier version was being saved.
    this.base = text;
    this.version = savedVersion;
    this.edit(this.state.text);
  }
}

/** Keep an outstanding save and its conflict choices alive across Mail routes. */
export const SignatureContext = createContext<SignatureSync | null>(null);

export function useSignature(
  client: MailClient,
  session: PodSession,
  account: string,
  enabled = true,
) {
  const shared = useContext(SignatureContext);
  const editor = useMemo(
    () =>
      shared?.client === client && shared.owner === session && shared.account === account
        ? shared
        : new SignatureSync(client, session, account, !shared),
    [shared, client, session, account],
  );
  const state = useSyncExternalStore(editor.subscribe, editor.snapshot, editor.snapshot);
  useEffect(() => {
    if (!enabled || !session.webId) return;
    // A link into Compose or Settings can be the first visit in hours. A server
    // without change notifications should still supply the latest signature.
    if (shared === editor) {
      if (!editor.pendingSave) void editor.sync();
      return;
    }
    const refresh = () => void editor.sync();
    const flush = () => {
      if (editor.pendingSave && editor.state.conflict === undefined) refresh();
    };
    const hidden = () => {
      if (document.hidden) flush();
    };
    const release = warnBeforeLeaving(() => editor.needsWarning, {
      save: async () => {
        await editor.sync();
        return !editor.needsWarning;
      },
    });
    const unregister = registerOpenCopy(session.webId, async () => {
      if (editor.pendingSave) await editor.sync();
    });
    const unsubscribe = session.subscribe?.((url) => {
      if (url === editor.url) refresh();
    });
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      unsubscribe?.();
      release();
      unregister();
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [shared, editor, enabled, session]);
  return { editor, ...state };
}
