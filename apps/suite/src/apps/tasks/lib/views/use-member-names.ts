// AUTHORED-BY Claude Opus 5.6
"use client";
import { shortWebId } from "@/lib/profile/display-name";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { memberName } from "./member-name";

/** People's names from their profiles, or a short label for a WebID whose profile has none. */
export function useMemberNames(webIds: (string | undefined)[]) {
  const displayName = useDisplayNames(webIds);
  return (webId: string) => {
    const name = displayName(webId);
    return name === shortWebId(webId) ? memberName(webId) : name;
  };
}
