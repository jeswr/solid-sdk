// AUTHORED-BY Claude Opus 5.6
"use client";
import { type AskedItem, canKeep, keepAgreement } from "@/lib/other-pods/agreements";
import type { PodSession } from "@/lib/session/pod-session";
import { OpenWithAccount } from "./open-with-account";

type Grant = NonNullable<Extract<PodSession, { mode: "solid" }>["grantResource"]>;

/**
 * Whether a link refused with this error may open once the reader agrees to send their account to
 * it. Apps read other people's pods without credentials, so a private one answers 401 first.
 */
export function sharedLinkGrant(
  session: PodSession | undefined,
  url: string,
  error: unknown,
): Grant | undefined {
  const status = error instanceof Error && "status" in error ? error.status : undefined;
  if (status !== 401 || session?.mode !== "solid" || url.startsWith(session.storageUrl)) return;
  return session.grantResource;
}

/**
 * The consent for a shared link: names every address, grants all or none, then opens it. With
 * `keep`, what the person agrees to is remembered on this device where that is possible, and each
 * address gets permission of its own, so that withdrawing a folder ends all that it alone allowed.
 */
export function OpenSharedLink({
  grant,
  addresses,
  kind,
  keep,
  pageOnly = [],
  onGranted,
}: {
  grant: Grant;
  addresses: readonly string[];
  kind: string;
  /** Whose agreement it is, and to which item these addresses belong. */
  keep?: { session: PodSession; item: AskedItem };
  /** Those of `addresses`, such as a folder, that are asked about again once this page closes. */
  pageOnly?: readonly string[];
  onGranted: () => void;
}) {
  const kept = addresses.filter((address) => !pageOnly.includes(address));
  const lasts = keep && (canKeep(keep.item, kept) ? "device" : "page");
  return (
    <OpenWithAccount
      url={addresses}
      kind={kind}
      {...(lasts && { lasts })}
      askAgain={lasts === "device" ? pageOnly : []}
      open={async () => {
        // Every grant starts within the click that allows it.
        const results = await Promise.allSettled(
          addresses.map(async (address) =>
            keep ? grant(address, { exact: true }) : grant(address),
          ),
        );
        const refused = results.find((result) => result.status === "rejected");
        if (refused) {
          for (const result of results) if (result.status === "fulfilled") result.value.revoke();
          throw refused.reason;
        }
        if (keep?.session.mode === "solid") {
          const granted = results.flatMap((result, index) =>
            result.status === "fulfilled"
              ? [[addresses[index] as string, result.value] as const]
              : [],
          );
          // Apart, as one that can't be kept would keep the others from being kept.
          for (const part of [kept, pageOnly]) {
            const allowed = new Map(granted.filter(([address]) => part.includes(address)));
            if (allowed.size) keepAgreement(keep.session, keep.item, allowed);
          }
        }
        onGranted();
      }}
    />
  );
}
