// AUTHORED-BY Claude Opus 5.6
/**
 * One line for each app that keeps its records below its own folder, where Home does not read them
 * one by one: "3 accounts, 5 months of transactions" for Money. It reads folder listings only, never
 * a record, so the number of requests is fixed however much an app holds.
 */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { inLeftOutApp } from "@/lib/left-out-apps";
import { isHidden, readResource, subjectOf } from "./rdf";

export interface AppSummary {
  /** The Home domain it is shown under. */
  domain: string;
  app: string;
  href: string;
  /** What the app holds, or undefined when that could not be read. */
  text?: string;
}

interface Folder {
  /** Below the storage root, ending in "/". */
  path: string;
  /** "account", for a folder whose entries are things a person would count. */
  one?: string;
  many: string;
  /** Each entry is a folder of its own, other than those in `except`. */
  nested?: boolean;
  except?: readonly string[];
}

interface Source {
  domain: string;
  app: string;
  href: string;
  /** Read first: only the folders it lists are read. Without it, every folder is. */
  root?: string;
  folders: readonly Folder[];
}

const SOURCES: readonly Source[] = [
  {
    domain: "financial",
    app: "Money",
    href: "/money",
    folders: [
      { path: "money/accounts/", one: "account", many: "accounts" },
      { path: "money/transactions/", one: "month of transactions", many: "months of transactions" },
      { path: "money/budgets/", many: "budgets" },
    ],
  },
  {
    domain: "body-health",
    app: "Health",
    href: "/health",
    // Health makes these folders as it needs them, so its own folder says which to read.
    root: "health/",
    folders: [
      { path: "health/observations/", many: "measurements" },
      { path: "health/medications/", many: "medications" },
      { path: "health/workouts/", many: "workouts" },
      { path: "health/diary/", many: "diary entries" },
      { path: "health/conditions/", many: "conditions" },
      { path: "health/immunisations/", many: "vaccinations" },
      { path: "health/records/", many: "health records" },
    ],
  },
  {
    domain: "socials",
    app: "Contacts",
    href: "/contacts",
    folders: [{ path: "contacts/people/", one: "person", many: "people" }],
  },
  {
    domain: "socials",
    app: "Chat",
    href: "/chat",
    // Not a number: Chat also lists rooms in other people's pods, and not the ones that were left.
    folders: [{ path: "chat/rooms/", many: "conversations", nested: true }],
  },
  {
    domain: "socials",
    app: "Mail",
    href: "/mail",
    folders: [
      {
        path: "mail/",
        one: "mailbox",
        many: "mailboxes",
        nested: true,
        except: ["attachments/"],
      },
    ],
  },
];

/** The most requests one call makes. */
export const MAX_SUMMARY_REQUESTS = SOURCES.reduce(
  (total, source) => total + source.folders.length + (source.root ? 1 : 0),
  0,
);

/** The item counts to show: an app's own line says more than a count of the few items beside it. */
export function shownCounts(counts: ReadonlyMap<string, number>, apps: readonly AppSummary[]) {
  return new Map([...counts].filter(([id]) => !apps.some((app) => app.domain === id)));
}

const sentence = (parts: readonly string[]) => {
  const text = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(parts);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Only apps that hold something, or whose folders could not be read, get a line. */
export async function readAppSummaries(
  fetch: typeof globalThis.fetch,
  storage: string,
  signal: AbortSignal = AbortSignal.timeout(15_000),
): Promise<AppSummary[]> {
  /** What a folder holds, without hidden files; nothing when there is no such folder. */
  const list = async (path: string): Promise<string[]> => {
    const url = new URL(path, storage).href;
    try {
      const { dataset } = await readResource(fetch, url, signal);
      return subjectOf(dataset, url).contains.filter((child) => !isHidden(child, storage));
    } catch (error) {
      if (error instanceof RdfFetchError && [404, 410].includes(error.status ?? 0)) return [];
      throw error;
    }
  };
  const describe = async (folder: Folder) => {
    const except = folder.except?.map((name) => new URL(folder.path + name, storage).href);
    const count = (await list(folder.path)).filter(
      (child) => child.endsWith("/") === Boolean(folder.nested) && !except?.includes(child),
    ).length;
    if (!count) return undefined;
    if (!folder.one) return folder.many;
    return `${count.toLocaleString("en-GB")} ${count === 1 ? folder.one : folder.many}`;
  };
  const read = async ({ root, folders, ...app }: Source): Promise<AppSummary | undefined> => {
    try {
      const made = root === undefined ? undefined : await list(root);
      const parts = await Promise.all(
        folders
          .filter(({ path }) => !made || made.includes(new URL(path, storage).href))
          .map(describe),
      );
      const held = parts.filter((part) => part !== undefined);
      return held.length ? { ...app, text: sentence(held) } : undefined;
    } catch {
      return app;
    }
  };
  return (
    await Promise.all(SOURCES.filter(({ href }) => !inLeftOutApp(href.slice(1))).map(read))
  ).filter((summary) => summary !== undefined);
}
