// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Fetching for a lookup (TA-19). Until a message is verified, someone unknown chose the address in
 * it. So the gate fetches over HTTPS only, from public addresses only, follows no redirect, sends
 * no credentials and says nothing about the message but the identifier it asks about.
 *
 * What the host that is asked learns (TF-9): that a message naming the identifier has arrived. A
 * register learns the party; the host of a WebID learns that its document was read.
 */
import { createDirectHttpGuardedFetch } from "../../bindings/direct-http-guarded-fetch.js";
import type { Iri } from "../../core/types.js";
import { readReplies } from "../../wire/trust-replies.js";
import {
  type Dereference,
  type Dereferencer,
  type FetchedDocument,
  LookupNotMade,
} from "./dereference.js";
import { boundedProfile, type RootProfile } from "./settings.js";

type Fetch = ReturnType<typeof createDirectHttpGuardedFetch>;
export interface GuardedDereferenceOptions {
  readonly profile?: RootProfile;
  /** Milliseconds from any fixed point. */
  readonly clock?: () => number;
  /** Builds the guarded client from the limits it must keep. Tests give it another transport. */
  readonly connect?: (limits: ClientLimits) => Fetch;
}
export interface ClientLimits {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly maxRedirects: 0;
}

const DOCUMENT_TYPES = "text/turtle, application/ld+json;q=0.9";

/**
 * The reference endpoint for a register-chain 0.2 question about one party.
 */
export function repliesAddress(issuer: Iri, party: Iri): string {
  const url = new URL("/.well-known/answerable-trust", issuer);
  url.searchParams.set("issuer", issuer);
  url.searchParams.set("party", party);
  return url.href;
}

/** The fetches made in the current period, by what they count against. */
class FetchBudget {
  #made: { readonly at: number; readonly sender: string; readonly host: string }[] = [];
  constructor(
    private readonly profile: RootProfile,
    private readonly clock: () => number,
  ) {}
  /** Counts a fetch, or refuses it when one of the three limits is reached. */
  spend(sender: string, host: string): void {
    const now = this.clock();
    const { periodMs, fetches, fetchesPerSender, fetchesPerHost } = this.profile;
    this.#made = this.#made.filter(({ at }) => now - at < periodMs);
    const made = (key: "sender" | "host", value: string) =>
      this.#made.filter((request) => request[key] === value).length;
    if (
      this.#made.length >= fetches ||
      made("sender", sender) >= fetchesPerSender ||
      made("host", host) >= fetchesPerHost
    )
      throw new LookupNotMade("limited");
    this.#made.push({ at: now, sender, host });
  }
}

export function guardedDereferencer({
  profile: requested,
  clock = () => performance.now(),
  connect = createDirectHttpGuardedFetch,
}: GuardedDereferenceOptions = {}): Dereferencer {
  const profile = boundedProfile(requested);
  const budget = new FetchBudget(profile, clock);
  const client = connect({
    maxBytes: profile.maxBytes,
    timeoutMs: profile.fetchMs,
    maxRedirects: 0,
  });
  return {
    begin(sender: Iri): Dereference {
      const deadline = AbortSignal.timeout(profile.lookupMs);
      const documents = new Map<string, Promise<FetchedDocument | undefined>>();
      const load = async (address: string, accept: string): Promise<Response> => {
        if (deadline.aborted || !URL.canParse(address) || new URL(address).protocol !== "https:")
          throw new LookupNotMade("down");
        budget.spend(sender, new URL(address).host);
        let response: Response;
        try {
          response = await client(address, {
            headers: { accept },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "manual",
            signal: deadline,
          });
        } catch {
          throw new LookupNotMade("down");
        }
        // A redirect is not followed, so an address is never swapped for another one.
        if (
          deadline.aborted ||
          response.redirected ||
          response.type === "opaqueredirect" ||
          isRedirect(response)
        )
          throw new LookupNotMade("down");
        return response;
      };
      const text = async (response: Response): Promise<string> => {
        try {
          const body = await response.text();
          deadline.throwIfAborted();
          return body;
        } catch {
          throw new LookupNotMade("down");
        }
      };
      return {
        document(address) {
          const loaded =
            documents.get(address) ??
            load(address, DOCUMENT_TYPES).then(async (response) => {
              if (response.status === 404 || response.status === 410) return undefined;
              if (!response.ok) throw new LookupNotMade("down");
              return {
                body: await text(response),
                mediaType: response.headers.get("content-type") ?? "",
              };
            });
          documents.set(address, loaded);
          return loaded;
        },
        async replies(issuer, party) {
          const response = await load(repliesAddress(issuer, party), "application/json");
          // Only an issuer that says so has nothing. A missing page is a service that is not there.
          if (response.status !== 200) throw new LookupNotMade("down");
          const replies = readReplies(await text(response));
          if (!replies) throw new LookupNotMade("down");
          return replies;
        },
      };
    },
  };
}

const isRedirect = ({ status }: Response) => status >= 300 && status < 400;
