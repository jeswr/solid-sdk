// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Fetching for a lookup (TA-19). Until a message is verified, someone unknown chose the address in
 * it. So the gate fetches over HTTPS only, from public addresses only, follows no redirect, sends
 * no credentials and says nothing about the message but the identifier it asks about.
 *
 * What the host that is asked learns (TF-9): that a message naming the identifier has arrived. A
 * register learns the party; the host of a WebID learns that its document was read.
 */
import { z } from "zod";
import { createDirectHttpGuardedFetch } from "../../bindings/direct-http-guarded-fetch.js";
import type { Iri } from "../../core/types.js";
import {
  type Dereference,
  type Dereferencer,
  type FetchedDocument,
  LookupNotMade,
} from "./dereference.js";
import { ROOT_PROFILE, type RootProfile } from "./settings.js";

type Fetch = typeof globalThis.fetch;
export interface GuardedDereferenceOptions {
  readonly profile?: RootProfile;
  /** Milliseconds from any fixed point. */
  readonly clock?: () => number;
  /** Replaces the guarded client in tests. It must refuse the same addresses. */
  readonly client?: Fetch;
}

const DOCUMENT_TYPES = "text/turtle, application/ld+json;q=0.9";
const replySchema = z.strictObject({ replies: z.array(z.string().max(64 * 1024)).max(8) });

/**
 * Where an issuer publishes what it has signed about a party. `register-chain` 0.2 has to settle
 * this address; until it does, it is the only place that knows it.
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
      this.#made.filter((fetch) => fetch[key] === value).length;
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
  profile = ROOT_PROFILE,
  clock = () => performance.now(),
  client = createDirectHttpGuardedFetch({
    maxBytes: profile.maxBytes,
    timeoutMs: profile.fetchMs,
    maxRedirects: 0,
  }) as Fetch,
}: GuardedDereferenceOptions = {}): Dereferencer {
  const budget = new FetchBudget(profile, clock);
  return {
    begin(sender: Iri): Dereference {
      const deadline = AbortSignal.timeout(profile.lookupMs);
      const documents = new Map<string, Promise<FetchedDocument | undefined>>();
      const load = async (address: string, accept: string): Promise<Response> => {
        if (!URL.canParse(address) || new URL(address).protocol !== "https:")
          throw new LookupNotMade("down");
        budget.spend(sender, new URL(address).host);
        let response: Response;
        try {
          response = await client(address, {
            headers: { accept },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "manual",
            signal: AbortSignal.any([deadline, AbortSignal.timeout(profile.fetchMs)]),
          });
        } catch {
          throw new LookupNotMade("down");
        }
        // A redirect is not followed, so an address is never swapped for another one.
        if (response.redirected || response.type === "opaqueredirect" || isRedirect(response))
          throw new LookupNotMade("down");
        return response;
      };
      const text = async (response: Response): Promise<string> => {
        try {
          return await response.text();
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
          const body = await text(response);
          try {
            return replySchema.parse(JSON.parse(body)).replies;
          } catch {
            throw new LookupNotMade("down");
          }
        },
      };
    },
  };
}

const isRedirect = ({ status }: Response) => status >= 300 && status < 400;
