// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { containerExists } from "@/lib/existing-container";
import { type ContainerOwner, ownerOnlyContainers } from "@/lib/private-container";
import { createMoneyStore, MoneyIoError } from "../model";
/**
 * The trusted session's transport, storage, owner and mode. Owner and mode drive the
 * owner-only check that every Money write passes.
 */
export type MoneyClient = Pick<ContainerOwner, "fetch" | "storageUrl" | "webId" | "mode">;
/** Kept for callers that provision; every Money client now carries the owner. */
export type MoneyOwnerClient = MoneyClient;
export const moneyRoot = (client: MoneyClient) => new URL("money/", client.storageUrl).href;
const privacyOf = (client: MoneyClient) => ownerOnlyContainers(client, "Money");
/**
 * The Money store for a client. Every write first proves the folder it lands in is the
 * owner's alone (verified, never rewritten, and checked again every few minutes), and refuses with
 * PrivateContainerError otherwise. `transport` replaces the request transport only; the
 * check still runs through the client's own session.
 */
export const storeOf = (client: MoneyClient, transport: typeof globalThis.fetch = client.fetch) =>
  createMoneyStore(transport, moneyRoot(client), { beforeWrite: privacyOf(client).beforeWrite });
/** Create a Money container if absent, then seal it (created) or verify it (already there). */
export async function ensureContainer(client: MoneyClient, path: string) {
  const url = new URL(path, moneyRoot(client));
  const response = await client.fetch(url, {
    method: "PUT",
    redirect: "error",
    headers: {
      "if-none-match": "*",
      "content-type": "text/turtle",
      link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
    },
    body: "",
  });
  if (!response.ok && !containerExists(response)) throw new MoneyIoError(response.status);
  await privacyOf(client).require(url.href, response.ok);
}
/**
 * Provision only absent containers; a 412 means another caller already created it. Each
 * container this call creates is sealed owner-only and each existing one is verified. Writes
 * made later through storeOf verify their own folder too, so financial data is never written
 * into a Money folder that is not the owner's alone.
 */
export async function provision(client: MoneyClient) {
  await ensureContainer(client, "");
  // Each is made, sealed and checked on its own below a folder that is already sealed.
  const made = await Promise.allSettled(
    ["accounts/", "transactions/", "statements/"].map((path) => ensureContainer(client, path)),
  );
  for (const result of made) if (result.status === "rejected") throw result.reason;
}
/**
 * The same client, asking for each address once. For work that goes over the same documents a few
 * times, such as the preview of a statement. Not for anything that writes.
 */
export function readOnce(client: MoneyClient): MoneyClient {
  const answers = new Map<string, Promise<Response>>();
  return {
    ...client,
    fetch: async (input, init) => {
      const url = String(input);
      const asked = answers.get(url) ?? client.fetch(input, init);
      answers.set(url, asked);
      try {
        const answer = await asked;
        // One that a server couldn't give this time may come the next.
        if (answer.status >= 500) answers.delete(url);
        return answer.clone();
      } catch (cause) {
        answers.delete(url);
        throw cause;
      }
    },
  };
}
