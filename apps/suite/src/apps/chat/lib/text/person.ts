// AUTHORED-BY Claude Opus 5.5
/** Path segments that name a profile document rather than a person on a shared host. */
/** The longest user segment shown, so a crafted address cannot flood the members list. */
const MAX_USER = 40;
const PROFILE_SEGMENTS = new Set(["profile", "card", "people", "users", "u"]);
/**
 * A plain label for a person whose profile gives no name: never the WebID itself. The host, and
 * on a shared host the first path segment that is not a profile-document segment
 * (`https://pod.example/alice/profile/card#me` reads "alice (pod.example)"). Anything that is
 * not an http(s) address reads "Someone".
 */
export function personLabel(webId: string): string {
  let url: URL;
  try {
    url = new URL(webId);
  } catch {
    return "Someone";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Someone";
  const user = url.pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment).trim();
      } catch {
        return "";
      }
    })
    .find((segment) => segment && !PROFILE_SEGMENTS.has(segment.toLowerCase()));
  return user && !user.includes(".") ? `${user.slice(0, MAX_USER)} (${url.host})` : url.host;
}
