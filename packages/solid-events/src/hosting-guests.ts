// AUTHORED-BY GPT-6.3 Astra
import { hostedTarget } from "./hosting-access.js";
import { getHostingFile } from "./hosting-documents.js";
import { ensure, validateHostedEvent } from "./hosting-protocol.js";
import { entities } from "./model.js";
import type { Invitation } from "./repository.js";

/** Recognise paths requiring stronger verification before normalisation.
 * This only rejects aliases. A recognised path must still pass hostedTarget. */
export function isHostingAddress(value: string): boolean {
  const raw = value.split(/[?#]/, 1)[0] as string;
  let decoded = raw.replaceAll("\\", "/");
  for (let i = 0; i < 3; i++) {
    if (/\/hosted\/+events(?:\/|$)/i.test(decoded)) return true;
    if (!decoded.includes("%")) break;
    decoded = decoded
      .replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
      .replaceAll("\\", "/");
  }
  try {
    return /\/hosted\/+events(?:\/|$)/i.test(new URL(decoded).pathname);
  } catch {
    return false;
  }
}

/** The verified storage owner comes from public discovery, never the event.
 * Reject unrecognised statements even if the generated accessor ignored them. */
export async function readHostedInvitation(
  fetch: typeof globalThis.fetch,
  url: string,
  owner: string,
): Promise<Invitation> {
  ensure(hostedTarget(url)?.eventUrl === url);
  const { dataset, etag } = await getHostingFile(fetch, url, "event");
  const event = entities.Event.parse(url, dataset);
  ensure(
    event &&
      event.publication === "published" &&
      event.image === undefined &&
      event.onlineUrl === undefined,
  );
  validateHostedEvent(event, owner);
  ensure(entities.Event.build(url, event).equals(dataset));
  return { ...event, url, etag };
}
