// AUTHORED-BY GPT-6.3 Astra
import type { YWebSocket, YWebSocketConstructor } from "@jeswr/y-solid";
import type { PresenceChannel, PresenceRoomOptions } from "@jeswr/y-solid/presence";

/** A switch can take effect before the view unmounts. Stop traffic immediately
 * and close once, outside delivery (closing can itself emit an update). */
export function accountScope(active: (() => boolean) | undefined, close: () => void) {
  if (active?.() === false) throw new DOMException("Account closed", "AbortError");
  let ended = false;
  return () => {
    if (!ended && active?.() === false) {
      ended = true;
      queueMicrotask(close);
    }
    return !ended;
  };
}

/** A sync request alone can cause the provider to send the entire text, even
 * when the editor hasn't changed. Check the socket itself in both directions. */
export function accountSocket(open: () => boolean, supplied?: YWebSocketConstructor) {
  const Socket = supplied ?? (globalThis as { WebSocket?: YWebSocketConstructor }).WebSocket;
  if (!Socket) return;
  type Listener = Parameters<YWebSocket["addEventListener"]>[1];
  return class extends Socket {
    readonly #bound = new WeakMap<Listener, Listener>();
    constructor(url: string) {
      if (!open()) throw new DOMException("Account closed", "AbortError");
      super(url);
    }
    override send(data: Uint8Array) {
      if (open()) super.send(data);
    }
    override addEventListener(...[type, listener]: Parameters<YWebSocket["addEventListener"]>) {
      const bound =
        this.#bound.get(listener) ??
        ((event: never) => {
          if (open()) listener(event);
        });
      this.#bound.set(listener, bound);
      super.addEventListener(type, bound);
    }
    override removeEventListener(
      ...[type, listener]: Parameters<YWebSocket["removeEventListener"]>
    ) {
      super.removeEventListener(type, this.#bound.get(listener) ?? listener);
    }
  };
}

export function accountChannel(
  open: () => boolean,
  channel: PresenceRoomOptions["channel"],
): NonNullable<PresenceRoomOptions["channel"]> {
  const create =
    channel ??
    (typeof BroadcastChannel === "function" && ((name: string) => new BroadcastChannel(name)));
  if (!create) return false;
  return (name: string) => {
    const inner = create(name);
    const outer: PresenceChannel = {
      onmessage: null,
      postMessage(data) {
        if (open()) inner.postMessage(data);
      },
      close() {
        inner.onmessage = null;
        inner.close();
      },
    };
    inner.onmessage = (event) => {
      if (open()) outer.onmessage?.(event);
    };
    return outer;
  };
}
