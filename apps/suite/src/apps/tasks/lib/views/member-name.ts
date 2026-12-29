// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
/**
 * A short label for a WebID. Path-based pods share one host, so the first path segment (the
 * pod name) is kept: `https://pod.example/alice/profile/card#me` reads `pod.example/alice`,
 * not `pod.example` for every member (int10 590-F6). Subdomain pods keep the host alone.
 */
export function memberName(webId: string) {
  let displayName = webId;
  try {
    const url = new URL(webId);
    const [first, ...rest] = url.pathname.split("/").filter(Boolean);
    const podName = first && rest.length > 0 && first !== "profile" ? first : undefined;
    displayName = podName ? `${url.hostname}/${decodeSegment(podName)}` : url.hostname;
  } catch {
    /* Keep foreign IRIs renderable. */
  }
  return displayName;
}
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
