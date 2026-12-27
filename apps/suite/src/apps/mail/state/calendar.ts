// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/pod-session";

type Owner = Pick<PodSession, "mode" | "webId" | "storageUrl" | "active">;
type Fields = Pick<URLSearchParams, "get" | "getAll" | "has">;

/** Only the most recent handover in this tab. A reload still has a working return link. */
let pending:
  | {
      owner: string;
      address: string;
      words: string;
      guest: string | undefined;
    }
  | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
const ownerOf = ({ mode, webId, storageUrl }: Owner) => JSON.stringify([mode, webId, storageUrl]);

export function eventFromMail(
  session: Owner,
  name: string,
  description: string,
  words: string,
  guest?: string,
): string {
  clearTimeout(expiry);
  pending = undefined;
  const params = new URLSearchParams({ name, description });
  if ((words || guest) && session.active?.() !== false) {
    params.set("fromMail", crypto.randomUUID());
    pending = { owner: ownerOf(session), address: params.toString(), words, guest };
    expiry = setTimeout(() => {
      pending = undefined;
    }, 5 * 60_000);
  }
  return `/calendar/e/new?${params}`;
}

/** Values for Calendar's form readers only. Never add private text to the router's parameters. */
export function mailEventFields(params: URLSearchParams, session: Owner): Fields {
  if (
    !pending ||
    session.active?.() === false ||
    pending.owner !== ownerOf(session) ||
    pending.address !== params.toString()
  )
    return params;
  const values = new URLSearchParams(params);
  const { guest, words } = pending;
  if (guest) values.set("people", guest);
  if (words) values.set("description", `${words}\n\n${params.get("description")}`);
  return {
    get: (key) => values.get(key),
    getAll: (key) => values.getAll(key),
    has: (key) => values.has(key),
  };
}
