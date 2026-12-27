// AUTHORED-BY GPT-6.3 Astra
import { accountScope } from "./account";

export interface LocalEdits {
  /** Signal only after a device transaction has committed. */
  saved(): void;
  close(): void;
}

/** Same-browser invalidation for an app's authorised local copy. Names must
 * be scoped to that copy. A message from any sender can only ask the app to
 * re-read it. No editor data ever travels on this channel. */
export function watchLocalEdits(
  name: string,
  refresh: () => void,
  active?: () => boolean,
): LocalEdits | undefined {
  if (typeof BroadcastChannel !== "function" || active?.() === false) return;
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(name);
  } catch {
    // Some storage partitions expose the API but decline to open it.
    return;
  }
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.onmessage = null;
    channel.close();
  };
  const open = accountScope(active, close);
  channel.onmessage = () => {
    if (!closed && open()) refresh();
  };
  return {
    saved() {
      if (closed || !open()) return;
      try {
        channel.postMessage(null);
      } catch {
        // A best-effort hint must never turn a durable write into a failure.
        close();
      }
    },
    close,
  };
}
