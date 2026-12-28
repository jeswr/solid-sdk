// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Where each item of the old pod goes in the new one, and which names cannot go anywhere.
import { assertWithinPodScope } from "@jeswr/guarded-fetch";

/** The one query a pod address may carry: Inrupt keeps a resource's access rules there. */
const ACCESS_QUERY = /\?ext=acr$/;
/** A percent sign that hides another escape could turn into a slash or a dot on the way. */
const DOUBLE_ENCODED = /%25(?:2e|2f|5c|25|00)/i;

/** A plain address inside the pod, as the server is asked for it; anything else is refused. */
export function podUrl(root: string, url: string): string {
  if (
    typeof url !== "string" ||
    /[?#\\]/.test(url.replace(ACCESS_QUERY, "")) ||
    DOUBLE_ENCODED.test(url)
  )
    throw new TypeError("A plain pod resource URL is required");
  return assertWithinPodScope(root, url);
}

/**
 * Whether something the old pod lists can be asked for, and named in the new pod. `dollar` is for
 * servers that keep a file's type after a dollar sign, and so refuse such a name.
 */
export function isMovableName(root: string, url: string, dollar: boolean): boolean {
  if (ACCESS_QUERY.test(url)) return false;
  try {
    const name = decodeURIComponent(new URL(podUrl(root, url)).pathname);
    return !(dollar && /\$\.\w+$/u.test(name));
  } catch {
    return false;
  }
}

/**
 * The new address of `url`, an address in the old pod. Every name in it is encoded the one way
 * Community Solid Server accepts (`a:b` as `a%3Ab`): it answers 401 to a request for any other.
 */
export function targetUrlFor(url: string, sourceRoot: string, destination: string): string {
  const end = url.search(/[?#]/);
  const document = end < 0 ? url : url.slice(0, end);
  const path = document
    .slice(sourceRoot.length)
    .split("/")
    .map((name) => {
      try {
        return encodeURIComponent(decodeURIComponent(name));
      } catch {
        return name;
      }
    })
    .join("/");
  return destination + path + url.slice(document.length);
}

/** Community Solid Server keeps access rules and descriptions under these endings. */
const RESERVED = /\.(?:acl|acr|meta)\/?$/i;
export const isReservedName = (url: string): boolean =>
  RESERVED.test(decodeURIComponent(new URL(url).pathname));

/** Reject dot segments before URL parsing can silently choose a different folder. */
export function checkedDestination(root: string, input: string): string {
  if (/(^|\/)(?:\.|%2e){1,2}(?:\/|$)|[?#\t\r\n]/i.test(input))
    throw new TypeError("Ambiguous folder address");
  const url = podUrl(root, input);
  if (!url.endsWith("/")) throw new TypeError("Target container must end with a slash");
  if (url !== root && isReservedName(url)) throw new TypeError("Reserved folder name");
  return url;
}

/** Writing anywhere in an overlapping tree risks changing the source itself. */
export function assertDisjoint(source: string, target: string): void {
  const oldPod = new URL(source);
  const newPod = new URL(target);
  const oldPath = decodeURIComponent(oldPod.pathname).normalize();
  const newPath = decodeURIComponent(newPod.pathname).normalize();
  if (
    oldPod.origin === newPod.origin &&
    (oldPath.startsWith(newPath) || newPath.startsWith(oldPath))
  )
    throw new TypeError("Source and target pods must be disjoint");
}

/**
 * Lets the shared inventory list a person's own files with such endings, which it takes for a
 * server's own. `shown` is the name it sees, `real` the address in the pod.
 */
export function reservedNames() {
  const mark = `-${crypto.randomUUID()}`;
  return {
    shown: (url: string) => (isReservedName(url) ? url.replace(/\/?$/, (end) => mark + end) : url),
    real: (url: string) => url.replaceAll(mark, ""),
  };
}
