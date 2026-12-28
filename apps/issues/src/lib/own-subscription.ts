// AUTHORED-BY Claude Opus 5.6
import { isWithinPodRoot } from "@jeswr/pod-access";

/** Where Community Solid Server takes subscriptions. It lies outside every pod. */
const SUBSCRIPTIONS = "/.notifications/WebSocketChannel2023/";
const CHANNEL = /^(?:http:\/\/www\.w3\.org\/ns\/solid\/notifications#)?WebSocketChannel2023$/;
const MAX_BYTES = 16 * 1024;

/**
 * Whether a request only asks the selected storage's own server for live updates about something
 * in that storage. The address is fixed, so nothing a server or a profile says can move it, and
 * another person's storage never gets a subscription signed as this account.
 */
export async function isOwnSubscription(request: Request, storage: string): Promise<boolean> {
  if (
    request.method !== "POST" ||
    request.credentials === "omit" ||
    request.url !== new URL(SUBSCRIPTIONS, storage).href ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/ld+json"
  )
    return false;
  try {
    const text = await request.clone().text();
    if (text.length > MAX_BYTES) return false;
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null) return false;
    const { type, topic, sendTo } = body as Record<string, unknown>;
    return (
      typeof type === "string" &&
      CHANNEL.test(type) &&
      sendTo === undefined &&
      typeof topic === "string" &&
      isWithinPodRoot(storage, topic, { allowRoot: true })
    );
  } catch {
    return false;
  }
}
