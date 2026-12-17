// AUTHORED-BY Claude Opus 5.5
"use client";
import { useConnectionState } from "@/shell/sync/connection-state";

/** The native build signs in from the bundle; only the sign-in itself needs the network. */
export const nativeTarget = () => process.env.NEXT_PUBLIC_SUITE_TARGET === "native";

/**
 * MOB-P3 §4: a first launch with no network says why sign-in cannot finish yet. Static rendering
 * reads as online, so the notice appears only once the page is live in the WebView.
 */
export function NativeOfflineNotice({
  className,
  live = true,
}: {
  className?: string;
  live?: boolean;
}) {
  const offline = useConnectionState() === "offline";
  return nativeTarget() && offline ? (
    // Inside a page that is already a status region, `live={false}` avoids a nested one.
    <p role={live ? "status" : undefined} className={className}>
      You're offline. Connect to sign in.
    </p>
  ) : null;
}
