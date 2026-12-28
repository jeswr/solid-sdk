// AUTHORED-BY Claude Opus 5.6
import { isLoopbackHostname } from "@jeswr/pod-access/notify";

/**
 * Whether a Solid server on this computer may be used over plain http. Never in a released build:
 * the browser tests run a production build, so they set NEXT_PUBLIC_ISSUES_LOCAL_SERVERS for it.
 */
const inThisBuild = () =>
  process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_ISSUES_LOCAL_SERVERS === "1";

/** The same, and this page itself is served from this computer. */
export function localServersAllowed(): boolean {
  return (
    inThisBuild() &&
    typeof location !== "undefined" &&
    isLoopbackHostname(location.hostname)
  );
}
