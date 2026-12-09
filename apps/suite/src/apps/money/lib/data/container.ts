// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { type ContainerOwner, privateContainerCheck } from "@/lib/private-container";
import { createMoneyStore, MoneyIoError } from "../model";
export interface MoneyClient {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
}
export const moneyRoot = (client: MoneyClient) => new URL("money/", client.storageUrl).href;
export const storeOf = (client: MoneyClient) => createMoneyStore(client.fetch, moneyRoot(client));
/** A client that may provision: the trusted session's owner and mode, for the owner-only check. */
export type MoneyOwnerClient = MoneyClient & Pick<ContainerOwner, "webId" | "mode">;
/**
 * Provision only absent containers; a 412 means another caller already created it. Each
 * container this call creates is sealed owner-only and each existing one is verified, so
 * financial data is never written into a container that is not the owner's alone.
 */
export async function provision(client: MoneyOwnerClient) {
  const requirePrivate = privateContainerCheck(client, "Money");
  for (const path of ["", "accounts/", "transactions/", "statements/"]) {
    const response = await client.fetch(new URL(path, moneyRoot(client)), {
      method: "PUT",
      redirect: "error",
      headers: {
        "if-none-match": "*",
        "content-type": "text/turtle",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      },
      body: "",
    });
    if (!response.ok && response.status !== 412) throw new MoneyIoError(response.status);
    await requirePrivate(new URL(path, moneyRoot(client)).href, response.ok);
  }
}
