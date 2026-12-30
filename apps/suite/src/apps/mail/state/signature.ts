// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { MailProfile } from "@jeswr/solid-mail";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { appFolder } from "@/lib/app-folder";
import { PrivateContainerError } from "@/lib/private-container-error";
import { deviceWritesEnded } from "@/lib/session/device-storage";
import { registerOpenCopy, signedOutHere } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { isForbidden, type MailClient, mailErrorMessage } from "../lib/client";
import {
  hasStoredValue,
  type LoadedMail,
  MailError,
  mailHttpError,
  settingsDocument,
} from "../lib/model";

/** The old device setting, shared by this person's mail accounts on one pod. */
export const SIGNATURE_PREFIX = "suite.mail.signature.v1.";
/** A longer one would crowd the message out of the link that hands it to an email app. */
export const MAX_SIGNATURE = 500;
/** The line that mail apps put between a message and its signature. */
const SEPARATOR = "\n\n-- \n";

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
/** Whether it could be kept. */
export function saveSignature(owner: Owner, signature: string): boolean {
  try {
    if (signature.trim()) localStorage.setItem(signatureKey(owner), signature);
    else localStorage.removeItem(signatureKey(owner));
    return true;
  } catch {
    return false;
  }
}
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
interface Draft {
  text: string;
  base: string | null;
  /** Editing a long signature may outlive the version of it on the pod. */
  limit?: number;
}
const copyPrefix = "suite.mail.signature.copy.v1.";
const pendingPrefix = "suite.mail.signature.pending.v1.";
function read(key: string): Draft | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value?.key === key &&
      typeof value.text === "string" &&
      (value.base === null || typeof value.base === "string")
    )
      return value;
  } catch {
    /* Storage is optional. */
  }
  return undefined;
}
function keep(key: string, draft: Draft) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...draft, key }));
    return true;
  } catch {
    return false;
  }
}
function remove(key: string, text: string) {
  try {
    if (read(key)?.text === text) localStorage.removeItem(key);
  } catch {
    /* Reconcile again on the next read. */
  }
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

/** One editor per account. The base travels with an unsent edit across reloads. */
export class SignatureSync {
  readonly url: string;
  private readonly pending: string;
  private readonly copy: string;
  private readonly claim: string;
  private legacy: string;
  private base: string | null;
  private allowance: number;
  private dirty: boolean;
  private draftText: string | undefined;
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
    this.pending = pendingPrefix + suffix;
    this.copy = copyPrefix + suffix;
    this.claim = copyPrefix + JSON.stringify(identity);
    const draft = read(this.pending);
    this.draftText = draft?.text;
    this.legacy = migrate ? this.legacyForAccount() : "";
    this.base = draft ? draft.base : this.legacy ? null : (read(this.copy)?.base ?? null);
    const limit = draft?.limit;
    this.allowance =
      limit && Number.isSafeInteger(limit) && limit >= MAX_SIGNATURE && limit <= 2000
        ? limit
        : signatureLimit(this.base);
    this.dirty = !!draft || !!this.legacy;
    this.state = {
      text: draft?.text ?? (this.legacy || this.base || ""),
      status: "Checking signature…",
    };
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
    const claimed = read(this.claim);
    return claimed?.text === text && claimed.base !== this.url ? "" : text;
  }
  // Two tabs may have opened before either account was ready. A different
  // account may since have taken the old text. Never discard a new edit here.
  private checkMigration() {
    if (!this.legacy || this.legacyForAccount() === this.legacy) return;
    const untouched = this.draftText === undefined && this.state.text === this.legacy;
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
    const pending = read(this.pending);
    return !pending || pending.text !== this.state.text || pending.base !== this.base;
  }
  edit(text: string) {
    if (!this.active()) return;
    this.dirty = true;
    const saved = keep(this.pending, { text, base: this.base, limit: this.limit });
    if (saved) this.draftText = text;
    this.show({
      text,
      status: deviceStatus(saved),
      ...(this.state.conflict !== undefined ? { conflict: this.state.conflict } : {}),
    });
    clearTimeout(this.timer);
    if (this.state.conflict === undefined) this.timer = setTimeout(() => void this.sync(), 450);
  }
  private confirmed(text: string | null) {
    this.base = text;
    this.allowance = signatureLimit(text);
    this.dirty = false;
    if (text === null || !keep(this.copy, { text, base: text })) {
      try {
        localStorage.removeItem(this.copy);
      } catch {
        /* No cache. */
      }
    }
    // Never delete a newer edit from another tab.
    if (this.draftText !== undefined) remove(this.pending, this.draftText);
    this.draftText = undefined;
    if (this.legacy && this.legacyForAccount() === this.legacy) {
      saveSignature(this.owner, "");
      remove(this.claim, this.legacy);
      this.legacy = "";
    }
    this.show({ text: text ?? "", status: text === null ? "" : "Saved" });
  }
  usePod = () => {
    if (this.active() && this.state.conflict !== undefined) this.confirmed(this.state.conflict);
  };
  keepMine = () => {
    if (!this.active() || this.state.conflict === undefined) return;
    this.base = this.state.conflict;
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
    if (this.legacy) keep(this.claim, { text: this.legacy, base: this.url });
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
    if (!this.dirty || remote === this.state.text) return this.confirmed(remote);
    const { text } = this.state;
    if (remote !== this.base) return this.show({ text, status: "", conflict: remote });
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
    if (current === this.state.text) return this.confirmed(current);
    if (current !== text)
      return this.show({ text: this.state.text, status: "", conflict: current });
    // A keystroke landed while the earlier version was being saved.
    this.base = text;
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
