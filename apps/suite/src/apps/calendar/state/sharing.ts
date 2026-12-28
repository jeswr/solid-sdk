// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type AgentRef, readGrants } from "@jeswr/pod-access/roles";
import { wacView } from "@/lib/wac-view";
import { shareRoleRank } from "../../../shell/lib/share-options";
import type { InsideOptions } from "../../../shell/share/inside-access";
import {
  ShareError,
  type SharePerson,
  type ShareRole,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState,
} from "../../../shell/share/types";
import {
  MissingSharedResource,
  VerifiedWacSharingAdapter,
} from "../../../shell/share/verified-wac-adapter";
import type { SharingSession } from "../../drive/lib/sharing/adapter";
import type { CalendarAccount } from "./repository";
import type { CalendarInfo } from "./view";

type Role = SharePerson["role"] | undefined;
type Session = SharingSession & { mode: string };
const rank = (role: Role) => (role === "owner" ? Infinity : role ? shareRoleRank[role] : -1);
const higher = (a: Role, b: Role) => (rank(a) >= rank(b) ? a : b);
const roleOf = (state: SharingState, webId: string): Role =>
  state.people.find((person) => person.webId === webId)?.role;
const linkRole = ({ general }: SharingState): Role =>
  general.mode === "restricted" ? undefined : general.role;

interface Part {
  current: Role;
  set: (role: ShareRole | undefined, opts?: ShareWriteOptions) => Promise<void>;
}
/**
 * One change to a calendar's document and to the folder that holds its events, now and later.
 * Whatever it takes away goes from the folder first, and whatever it gives reaches the folder
 * last, so a change that stops halfway never leaves events open to someone it was closing them to.
 */
async function change(
  document: Part,
  folder: Part,
  role: ShareRole | undefined,
  opts: ShareWriteOptions = {},
) {
  const { narrowOnly, signal } = opts;
  if (narrowOnly && rank(role) > rank(document.current)) throw new ShareError("would-grant");
  if (rank(folder.current) > rank(role)) await folder.set(role, opts);
  signal?.throwIfAborted();
  if (document.current !== role) await document.set(role, opts);
  if (narrowOnly || rank(folder.current) >= rank(role)) return;
  try {
    signal?.throwIfAborted();
    await folder.set(role, opts);
  } catch (error) {
    // Nobody is left with a calendar whose events they can't open: it is all given, or nothing.
    if (rank(document.current) < rank(role))
      await document.set(document.current as ShareRole | undefined).catch(() => undefined);
    throw error;
  }
}

/** A calendar is checked in two passes. The plan reads both parts, then setPerson or setGeneral
 * rediscovers each part immediately before its conditional write. Both use the same pinned
 * addresses. Reading each part twice within either pass would repeat the entire policy lookup. */
class CalendarPartAccess extends VerifiedWacSharingAdapter {
  protected override async openAccess(url: string, signal: AbortSignal) {
    return (await this.prepareAccess(url, signal)) ?? this.readAccess(url, signal);
  }
}

/** Shares a calendar as a whole: its document, and the folder with every event in it. */
export class CalendarSharingAdapter implements SharingAdapter {
  readonly listsAllGroups = true;
  readonly supportsCommenter = false;
  readonly supportsGeneralCommenter = false;
  private readonly parts: VerifiedWacSharingAdapter;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly session: Session,
    /** The folder with the events, where access removed later is also looked for. */
    readonly contents: string,
  ) {
    this.parts = new CalendarPartAccess(session);
  }
  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const task = this.tail.then(run);
    this.tail = task.catch(() => undefined);
    return task;
  }
  private async read(url: string, signal: AbortSignal) {
    const document = await this.parts.load(url, signal);
    // Every calendar is created with its folder; one made elsewhere may only get it now.
    try {
      return { document, folder: await this.parts.load(this.contents, signal) };
    } catch (error) {
      if (!(error instanceof MissingSharedResource)) throw error;
      signal.throwIfAborted();
      const made = await this.session.fetch(this.contents, {
        method: "PUT",
        signal,
        headers: {
          "If-None-Match": "*",
          "Content-Type": "text/turtle",
          Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      });
      if (!made.ok) throw new ShareError(made.status === 403 ? "forbidden" : "network");
    }
    return { document, folder: await this.parts.load(this.contents, signal) };
  }
  load(url: string, signal: AbortSignal): Promise<SharingState> {
    return this.inTurn(async () => {
      const { document, folder } = await this.read(url, signal);
      const ids = [...new Set([...document.people, ...folder.people].map(({ webId }) => webId))];
      const people = ids.map((webId) => ({
        webId,
        role: higher(roleOf(document, webId), roleOf(folder, webId)) as SharePerson["role"],
      }));
      const behind = people.filter(
        ({ webId, role }) => roleOf(document, webId) !== role || roleOf(folder, webId) !== role,
      );
      const link = higher(linkRole(document), linkRole(folder));
      const groups = [...new Set([...(document.groups ?? []), ...(folder.groups ?? [])])];
      const readOnly = document.readOnly ?? folder.readOnly;
      return {
        ...(groups.length ? { groups } : {}),
        people,
        general: link
          ? { mode: "link", role: link as "viewer" | "editor" }
          : { mode: "restricted" },
        canManage: document.canManage && folder.canManage,
        ...(readOnly ? { readOnly } : {}),
        ...(behind.length
          ? {
              behind: {
                people: behind.map(({ webId }) => webId),
                resource: behind.every(({ webId, role }) => roleOf(document, webId) === role)
                  ? "the calendar's events"
                  : "part of the calendar",
              },
            }
          : {}),
      };
    });
  }
  private async person(
    url: string,
    webId: string,
    role: ShareRole | undefined,
    opts?: Parameters<SharingAdapter["setPerson"]>[3],
  ) {
    const { document, folder } = await this.read(url, opts?.signal ?? new AbortController().signal);
    const part = (target: string, state: SharingState): Part => ({
      current: roleOf(state, webId),
      set: (next, write) =>
        this.parts.setPerson(target, webId, next ?? null, write && { ...opts, ...write }),
    });
    await change(part(url, document), part(this.contents, folder), role, opts);
  }
  setPerson(...[url, webId, role, opts]: Parameters<SharingAdapter["setPerson"]>): Promise<void> {
    return this.inTurn(() => this.person(url, webId, role ?? undefined, opts));
  }
  /** Give each of these people, throughout the calendar, the access shown for them. */
  matchAccess(url: string, webIds: readonly string[]): Promise<void> {
    return this.inTurn(async () => {
      const { document, folder } = await this.read(url, new AbortController().signal);
      for (const webId of webIds) {
        const role = higher(roleOf(document, webId), roleOf(folder, webId));
        if (role && role !== "owner") await this.person(url, webId, role);
      }
    });
  }
  setGeneral(...[url, general, opts]: Parameters<SharingAdapter["setGeneral"]>): Promise<void> {
    return this.inTurn(async () => {
      // Anyone at all may look, never change: an event nobody signed can't be traced to anyone.
      if (general.mode !== "restricted" && (general.mode !== "link" || general.role === "editor"))
        throw new ShareError("unsupported");
      const { document, folder } = await this.read(
        url,
        opts?.signal ?? new AbortController().signal,
      );
      const part = (target: string, state: SharingState): Part => ({
        current: linkRole(state),
        set: (next, write) =>
          this.parts.setGeneral(
            target,
            next ? { mode: "link", role: "viewer" } : { mode: "restricted" },
            write,
          ),
      });
      await change(
        part(url, document),
        part(this.contents, folder),
        general.mode === "link" ? "viewer" : undefined,
        opts,
      );
    });
  }
  /** Take the same access off events that have rules of their own. */
  clearInside(folder: string, agent: AgentRef, opts?: InsideOptions) {
    return this.parts.clearInside(folder, agent, opts);
  }
}

/** Who else sees a calendar's events. */
export interface CalendarAudience {
  people: number;
  link: boolean;
}
const everyone = ({ type }: AgentRef) => type === "public" || type === "authenticated";
/** Undefined when it could not be read: nothing is then said about it. */
export async function calendarAudience(
  account: CalendarAccount,
  { container }: Pick<CalendarInfo, "container">,
): Promise<CalendarAudience | undefined> {
  try {
    const { grants } = await readGrants(container, {
      fetch: wacView(account.fetch, account.storageUrl),
      root: account.storageUrl,
      model: "wac",
      kind: "folder",
    });
    const others = grants.filter(
      ({ agent }) => !(agent.type === "webid" && agent.id === account.webId),
    );
    return {
      people: others.filter(({ agent }) => !everyone(agent)).length,
      link: others.some(({ agent }) => everyone(agent)),
    };
  } catch {
    return undefined;
  }
}
/** "Shared with 2 people", "Shared by link"; undefined while it is only the owner's. */
export function audienceText({ people, link }: CalendarAudience): string | undefined {
  if (link) return "Anyone with the link can see it";
  if (people) return `Shared with ${people} ${people === 1 ? "person" : "people"}`;
  return undefined;
}
