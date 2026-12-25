// AUTHORED-BY Claude Opus 5.6
// Every page needs these two, and none of what reading, sending or answering a request takes.
import type { Capabilities } from "@jeswr/suite-ui/sync";

/** Where every access request is reviewed: Home's consent sheet previews what approval grants. */
export const REQUESTS_HREF = "/permissions/requests";

/** Whether `NEXT_PUBLIC_SUITE_CAPS` leaves access requests on. */
export function accessRequestsEnabled(json?: string): boolean {
  try {
    return JSON.parse(json || "{}").accessRequests !== false;
  } catch {
    return true;
  }
}

/** On unless `NEXT_PUBLIC_SUITE_CAPS` or this page's own capabilities switch it off. */
export function accessRequestsOn(capabilities: Capabilities): boolean {
  return capabilities.accessRequests ?? accessRequestsEnabled(process.env.NEXT_PUBLIC_SUITE_CAPS);
}
