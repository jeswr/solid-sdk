// AUTHORED-BY Codex GPT-6.1-Sol
/** Issues display adaptation over the SDK's bounded LDN reader. */
import {
  createInboxDiscovery,
  createInboxReader,
  type InboxReaderOptions,
} from "@jeswr/pod-access/notify";
import { isOwnPodUrl } from "./own-pod";

export interface InboxNotification {
  url: string;
  types: string[];
  actor?: string;
  object?: string;
  target?: string;
  summary?: string;
  published?: string;
}
export interface InboxResult {
  inboxUrl: string | undefined;
  notifications: InboxNotification[];
  totalMembers: number;
  truncated: boolean;
}

/** The user's own profile could not be read, so whether they have an inbox is unknown. */
export class ProfileUnreadableError extends Error {
  constructor(readonly status?: number) {
    super("Couldn't read your profile to find your inbox.");
    this.name = "ProfileUnreadableError";
  }
}

/**
 * A transport wrapper private to one load. The SDK shares discovery per transport, and the
 * bare global fetch may carry whichever account is signed in, so a load never reuses another
 * load's (possibly another account's) cached discovery (int10 615-F4). Refresh re-reads, and
 * asks the server each time: a browser may otherwise show the list it kept, without new notices.
 */
function loadTransport(fetchImpl?: typeof fetch): typeof fetch {
  return (input, init) => (fetchImpl ?? globalThis.fetch)(input, { ...init, cache: "no-cache" });
}

async function discoverOwnInbox(
  webId: string,
  ownStorageUrls: readonly string[],
  transport: typeof fetch,
  devLoopback: boolean,
): Promise<string | undefined> {
  const { inbox, reason, status } = await createInboxDiscovery({
    fetch: transport,
    webId,
    ownStorageRoots: ownStorageUrls,
    devLoopback,
  })(webId);
  // An unreadable profile is an error the user can retry, not "no inbox" (int10 615-F2).
  if (reason === "network" || reason === "profile-unreadable") {
    throw new ProfileUnreadableError(status);
  }
  return inbox && isOwnPodUrl(inbox, ownStorageUrls) ? inbox : undefined;
}

export async function resolveOwnInbox(
  webId: string,
  ownStorageUrls: readonly string[],
  fetchImpl?: typeof fetch,
  devLoopback = false,
): Promise<string | undefined> {
  return discoverOwnInbox(webId, ownStorageUrls, loadTransport(fetchImpl), devLoopback);
}

/** Fetch up to 500 direct children, then display the newest 50 with an explicit limit warning. */
export async function readInbox(
  webId: string,
  ownStorageUrls: readonly string[],
  fetchImpl?: typeof fetch,
  maxFetch = 500,
  devLoopback = false,
): Promise<InboxResult> {
  const transport = loadTransport(fetchImpl);
  const options: InboxReaderOptions = {
    fetch: transport,
    webId,
    maxItems: maxFetch,
    includeUnknownActivities: true,
    ownStorageRoots: ownStorageUrls,
    devLoopback,
  };
  const reader = createInboxReader(options);
  const inboxUrl = await discoverOwnInbox(webId, ownStorageUrls, transport, devLoopback);
  if (!inboxUrl) return { inboxUrl, notifications: [], totalMembers: 0, truncated: false };
  const page = await reader.listPage(inboxUrl);
  return {
    inboxUrl,
    notifications: page.notifications.slice(0, 50).map(({ type, content, name, ...item }) => ({
      ...item,
      types:
        type === "Notification"
          ? []
          : type.split(", ").map((local) => `https://www.w3.org/ns/activitystreams#${local}`),
      summary: item.summary ?? content ?? name,
    })),
    totalMembers: page.members.length,
    truncated: page.truncated,
  };
}
