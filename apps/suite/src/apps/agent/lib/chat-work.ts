// AUTHORED-BY Claude Opus 5.6
import type { ActionProposal, ConversationTurn } from "@jeswr/agent-model";
import { askWhileSaving } from "../../../lib/ask-while-saving";
import type { DraftFile } from "./attachments";
import { AgentWriteError } from "./client";
import type { TurnAttempt } from "./conversation";

/** A message on its way to the pod. */
export interface PendingTurn extends TurnAttempt {
  key: string;
  text: string;
  /** When it was sent. It is saved with this time, however many tries that takes. */
  at: string;
  failed: boolean;
  /** Why the pod wouldn't take it, when it said so. */
  refused?: "full" | "large" | undefined;
  /** The request it is about, such as the draft it changes. */
  about?: ActionProposal | undefined;
  files?: readonly DraftFile[] | undefined;
}
export interface ChatState {
  text: string;
  /** The pictures and files that go with it. */
  files: readonly DraftFile[];
  about?: ActionProposal | undefined;
  pending: readonly PendingTurn[];
  /** Messages saved from here, shown until the pod's own listing holds them. */
  saved: readonly ConversationTurn[];
}
/**
 * What the person has written in one conversation but the pod doesn't show yet. It outlives the
 * screen, so words are never lost when a first message opens its conversation, or on a visit
 * elsewhere. It is kept in this tab's memory only, and goes when the tab does.
 */
export interface ChatWork {
  get(): ChatState;
  set(change: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)): void;
  subscribe(listener: () => void): () => void;
  /** Run after everything queued before it, so messages are saved in the order they were sent. */
  queue(job: () => Promise<void>): Promise<void>;
  /** Once nothing that was queued is still on its way. */
  settled(): Promise<void>;
  /** The conversation in the pod, once a first message has made one. */
  slug: string | undefined;
  /** The conversation was deleted: nothing more is saved in it. */
  dropped: boolean;
  /** The link that started it, which fills the box once. */
  link: string | undefined;
}

/** What the pod said about a message it wouldn't take, if trying again won't help. */
export function refusedFor(error: unknown): PendingTurn["refused"] {
  if (!(error instanceof AgentWriteError)) return undefined;
  return error.status === 507 ? "full" : error.status === 413 ? "large" : undefined;
}

export function createChatWork(slug?: string): ChatWork {
  let state: ChatState = { text: "", files: [], pending: [], saved: [] };
  let tail = Promise.resolve();
  let queued = 0;
  let dropped = false;
  /** Goes up with each deletion: what was queued before one is never saved after it. */
  let life = 0;
  const ask = askWhileSaving();
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(change) {
      state = { ...state, ...(typeof change === "function" ? change(state) : change) };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    queue(job) {
      if (!queued++) ask(true);
      const queuedIn = dropped ? undefined : life;
      const done = tail
        .then(() => (queuedIn === life ? job() : undefined))
        .finally(() => {
          if (!--queued) ask(false);
        });
      // One that fails must not keep the next from being saved.
      tail = done.catch(() => {});
      return done;
    },
    settled: () => tail,
    slug,
    get dropped() {
      return dropped;
    },
    set dropped(gone) {
      if (gone && !dropped) life++;
      dropped = gone;
    },
    link: undefined,
  };
}

/** Keyed by the signed-in session, so one account never sees what another was writing. */
const sessions = new WeakMap<object, Map<string, ChatWork>>();
function works(session: object) {
  const known = sessions.get(session) ?? new Map<string, ChatWork>();
  sessions.set(session, known);
  return known;
}
const newKey = (link: string | undefined) => `new ${link ?? ""}`;
/** A conversation's own work, or that of a new one, kept apart for each link that starts one. */
export function chatWork(session: object, slug: string | undefined, link?: string): ChatWork {
  const known = works(session);
  const key = slug ?? newKey(link);
  const work = known.get(key) ?? createChatWork(slug);
  known.set(key, work);
  return work;
}
/** A new conversation now has its place in the pod: its work moves there with it. */
export function openChatWork(session: object, work: ChatWork, slug: string) {
  // It was deleted while its first message was on its way.
  if (work.dropped) return;
  const known = works(session);
  for (const [key, value] of known) if (value === work) known.delete(key);
  known.set(slug, work);
}

/** The conversation was deleted, and what was being written in it goes too. */
export const dropChatWork = (session: object, slug: string): ChatWork => {
  const work = chatWork(session, slug);
  work.dropped = true;
  works(session).delete(slug);
  return work;
};
/** What has joined the words on another screen of its conversation, so that it does so once. */
const joined = new WeakSet<ChatWork>();
/**
 * The deletion was undone, and what was being written comes back. A message that was still on its
 * way waits for "Try again", because it may have been given up meanwhile.
 */
export function bringBackChatWork(session: object, slug: string, work: ChatWork) {
  if (joined.has(work)) return;
  const known = works(session);
  const { text, about, files, pending, saved } = work.get();
  const waiting = pending.map((turn) => ({ ...turn, failed: true }));
  // Its empty screen may be open, and have been written on.
  const opened = known.get(slug);
  if (!opened) {
    work.dropped = false;
    work.set({ pending: waiting });
    known.set(slug, work);
  } else if (opened !== work) {
    joined.add(work);
    opened.set((current) => ({
      ...takenBack(current, text, about, files),
      pending: [...waiting, ...current.pending],
      saved: [...saved, ...current.saved],
    }));
  }
}

/** What is searched for in the list of conversations, kept while a result is being read. */
const searches = new WeakMap<object, string>();
export const searchedFor = (session: object) => searches.get(session) ?? "";
export const keepSearch = (session: object, words: string) => {
  searches.set(session, words);
};

/** The list opens again without the conversation that had the focus: "New" takes it, once. */
const refocus = new WeakSet<object>();
export const focusNew = (session: object) => void refocus.add(session);
export const takeFocusNew = (session: object) => refocus.delete(session);

/** The box with an earlier message in it. What it was about comes along, unless other words wait. */
export function takenBack(
  { text, about, files }: ChatState,
  words: string,
  request: ActionProposal | undefined,
  brought: readonly DraftFile[] = [],
): Pick<ChatState, "text" | "about" | "files"> {
  const all = [...brought, ...files.filter(({ key }) => !brought.some((file) => file.key === key))];
  if (!withoutChange(text).trim()) return { text: words, about: request, files: all };
  return { text: backInBox(words, text), about: about ?? request, files: all };
}

/** The time to save a message under: later than any other from here, so each can be told apart. */
export function turnTime({ pending, saved }: ChatState, now = Date.now()): string {
  const latest = Math.max(
    0,
    ...pending.map(({ at }) => Date.parse(at)),
    ...saved.map(({ createdAt }) => Date.parse(createdAt)),
  );
  return new Date(Math.max(now, latest + 1)).toISOString();
}

const CHANGE = /^Change:\s*/;
/** Ask for a change in front of whatever has been typed already. */
export const asChange = (text: string) => `Change: ${text.replace(CHANGE, "")}`;
export const withoutChange = (text: string) => text.replace(CHANGE, "");
/** Put a message back in the box, once, above anything written since. */
export const backInBox = (words: string, text: string) => {
  if (!text.trim()) return words;
  if (!words.trim()) return text;
  return text === words || text.startsWith(`${words}\n\n`) ? text : `${words}\n\n${text}`;
};
