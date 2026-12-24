// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/types";

/** What was being done, and how a retry that worked says so. */
const DONE = { save: "Saved", delete: "Deleted", move: "Moved", "put back": "Put back" } as const;

/** A change that was lost after the person had left the app that made it. */
export interface Unsaved {
  /** The app's name, as the person knows it: `Trips`. */
  app: string;
  /** What was changed, to follow "your": `trip Lisbon`. */
  what: string;
  /** What was being done to it. Default `save`. */
  act?: keyof typeof DONE | undefined;
  /** Newer data is there now, so the change was refused. It can't be tried again. */
  changed?: boolean;
  /** What the person can do about it, when trying again is not enough. */
  detail?: string | undefined;
  /**
   * Do it again, for "Try again". Resolves to undefined once it is saved, or to what to say now.
   * It must keep the app's conditional write: report `changed` rather than replace newer data.
   */
  retry?: () => Promise<Unsaved | undefined>;
}
type Owner = Pick<PodSession, "webId" | "storageUrl">;
type Session = Owner & Pick<PodSession, "resume">;
/** One message on screen. Several lost changes to one thing share it, and are retried in order. */
interface Notice {
  session: Session;
  entries: Unsaved[];
}

const notices = new Map<string, Notice>();
let owner: (() => Owner | undefined) | undefined;

/**
 * The shell says whose messages may be on screen, and gets a function that closes them all.
 * Standalone previews have one account and set nothing.
 */
export function ownUnsaved(current: () => Owner | undefined): () => void {
  owner = current;
  return () => {
    if (owner === current) owner = undefined;
    for (const id of [...notices.keys()]) close(id);
  };
}
function close(id: string): void {
  notices.delete(id);
  toast.dismiss(id);
}
/** Whether this session's account is the one in use now, by live state rather than a render. */
function inUse({ webId, storageUrl }: Owner): boolean {
  if (!owner) return true;
  const now = owner();
  return now?.webId === webId && now.storageUrl === storageUrl;
}
const sentence = ({ act = "save", what, changed }: Unsaved) =>
  `We couldn't ${act} your ${what}${changed ? " because it was changed somewhere else" : ""}.`;

/**
 * Tell the person that a change was not saved, wherever they are now. For an app's failed saves
 * after it has closed; while it is open it shows its own errors. The message stays until the
 * change is saved, or the person closes it, or the account is switched or signed out. Nothing is
 * shown for an account that is no longer in use.
 */
export function reportUnsaved(session: Session, unsaved: Unsaved): void {
  if (!inUse(session)) return;
  const { app, act, what, changed, detail, retry } = unsaved;
  // Without a retry, the detail may be all there is of it: a second loss must not cover the first.
  const id = `suite.unsaved:${JSON.stringify([session.webId, app, act, what, !!changed, retry ? true : detail])}`;
  const notice = notices.get(id) ?? { session, entries: [] };
  notice.entries.push(unsaved);
  notices.set(id, notice);
  toast.error(sentence(unsaved), {
    id,
    description:
      detail ??
      (retry
        ? undefined
        : `Open ${app} ${changed ? "to see it as it is now" : "and make the change again"}.`),
    action: retry && {
      label: "Try again",
      onClick: (event) => {
        // The message stays and says how it went.
        event.preventDefault();
        void again(id, notice);
      },
    },
    onDismiss: () => {
      if (notices.get(id) === notice) notices.delete(id);
    },
  });
}

async function again(id: string, notice: Notice): Promise<void> {
  // A second click, or one that lost the race with the account's end.
  if (notices.get(id) !== notice) return;
  notices.delete(id);
  const { entries } = notice;
  const [first] = entries as [Unsaved];
  const { act = "save", what } = first;
  toast.loading(`Trying again to ${act} your ${what}`, {
    id,
    action: undefined,
    description: undefined,
    duration: Number.POSITIVE_INFINITY,
  });
  const left: Unsaved[] = [];
  // In the order they were made: a later change may build on an earlier one.
  for (const entry of entries) {
    // A retry goes out as the session that made the change, or not at all.
    if (notice.session.resume?.() === false) {
      const { retry: _retry, detail: _detail, ...rest } = entry;
      left.push(rest);
      continue;
    }
    const now = await entry.retry?.().catch(() => entry);
    if (now) left.push(now);
  }
  // Something else about it may have been lost meanwhile, which has the message now.
  if (!notices.has(id)) toast.dismiss(id);
  if (!inUse(notice.session)) return;
  if (!left.length) toast.success(`${DONE[act]} your ${what}`);
  for (const entry of left) reportUnsaved(notice.session, entry);
}
