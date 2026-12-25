// AUTHORED-BY Claude Opus 5.6
/** Who can open a shared list, through the suite's own sharing adapter. */
import {
  type CreateNotifyOptions,
  createNotify,
  shareNotification,
} from "@jeswr/pod-access/notify";
import type { PodSession } from "@/lib/session/pod-session";
import type { SharingAdapter, SharingState } from "@/shell/share/types";
import { counted } from "../words";

/** How long a message to someone may get. */
const MESSAGE_LIMIT = 300;
type Announcer = Pick<PodSession, "webId" | "storageUrl" | "mode"> & {
  readonly publicFetch?: typeof fetch;
};
/** The demo's people have no inbox that a message could reach. */
export const canTell = ({ mode, publicFetch }: Announcer): boolean =>
  mode !== "demo" && publicFetch !== undefined;

/**
 * Tells people about a list that they can now open. The name goes along, because the list's address
 * says nothing about it. Rejects when somebody could not be told.
 */
export async function tellPeople(
  session: Announcer,
  list: { readonly url: string; readonly name: string },
  people: readonly string[],
  message = "",
  notifier: (options: CreateNotifyOptions) => ReturnType<typeof createNotify> = createNotify,
): Promise<void> {
  if (!canTell(session)) return;
  const words = message.trim().slice(0, MESSAGE_LIMIT);
  const notify = notifier({
    webId: session.webId,
    fetch: session.publicFetch as typeof fetch,
    ownStorageRoots: [session.storageUrl],
  });
  const told = await Promise.all(
    people.map((person) =>
      notify(person, {
        ...shareNotification(list.url, "Viewer"),
        actor: session.webId,
        content: words ? `${list.name}: ${words}` : list.name,
      }),
    ),
  );
  if (told.some(({ delivered }) => !delivered)) throw new Error("Not everyone was told");
}

/** "Shared with 2 people and 1 group", or undefined while it is the owner's alone. */
export function audience(state: SharingState, webId: string): string | undefined {
  const people = state.people.filter((person) => person.role !== "owner" && person.webId !== webId);
  const groups = state.groups?.length ?? 0;
  if (state.general.mode !== "restricted") return "Shared with anyone who has the link";
  const parts = [
    people.length && (people.length === 1 ? "1 person" : `${people.length} people`),
    groups && counted(groups, "group"),
  ].filter(Boolean);
  return parts.length ? `Shared with ${parts.join(" and ")}` : undefined;
}
export const audienceOf = async (
  adapter: SharingAdapter,
  url: string,
  webId: string,
  signal: AbortSignal,
): Promise<string | undefined> => audience(await adapter.load(url, signal), webId);
