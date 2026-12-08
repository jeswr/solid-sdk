// AUTHORED-BY Claude Opus 5.5
/** Status surface defaults (globals) and ignored or redundant events. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStatusSurface, type OfflineStatusSurface } from '../src/status.js';

let surfaces: OfflineStatusSurface[] = [];
afterEach(() => {
  for (const s of surfaces) s.close();
  surfaces = [];
  vi.unstubAllGlobals();
});
function track(s: OfflineStatusSurface): OfflineStatusSurface {
  surfaces.push(s);
  return s;
}

describe('status surface defaults', () => {
  it('reports online and runs without navigator, window, BroadcastChannel or global events', () => {
    vi.stubGlobal('navigator', undefined);
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('BroadcastChannel', undefined);
    const s = track(createStatusSurface());
    expect(s.getSnapshot().online).toBe(true);
    s.markStale('https://pod/a');
    expect(s.getSnapshot().resources).toEqual({ 'https://pod/a': 'stale' });
  });

  it('follows navigator.onLine and listens on a global scope that dispatches events', () => {
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('window', undefined);
    const target = new EventTarget();
    vi.stubGlobal('addEventListener', target.addEventListener.bind(target));
    vi.stubGlobal('removeEventListener', target.removeEventListener.bind(target));
    const s = track(createStatusSurface());
    expect(s.getSnapshot().online).toBe(false);
    target.dispatchEvent(new Event('online'));
    expect(s.getSnapshot().online).toBe(true);
  });
});

describe('status surface ignored events', () => {
  function scripted() {
    let message: ((event: MessageEvent) => void) | undefined;
    const fire: Record<string, () => void> = {};
    const s = track(
      createStatusSurface({
        isOnline: () => true,
        channel: {
          addEventListener: (_type, listener) => {
            message = listener;
          },
          removeEventListener: () => undefined,
          close: () => undefined,
        },
        connectivity: {
          addEventListener: (type, listener) => {
            fire[type] = listener;
          },
          removeEventListener: () => undefined,
        },
      }),
    );
    const listener = vi.fn();
    s.subscribe(listener);
    return { s, listener, send: (data: unknown) => message?.({ data } as MessageEvent), fire };
  }

  it('drops channel messages without a URL', () => {
    const { s, listener, send } = scripted();
    s.markFresh('https://pod/a');
    listener.mockClear();
    send(undefined);
    send({ event: 'updated' });
    send({ event: 'updated', url: 42 });
    expect(listener).not.toHaveBeenCalled();
    expect(s.getSnapshot().resources).toEqual({ 'https://pod/a': 'fresh' });
  });

  it('does not notify for a redundant online/offline event or forgetting an unknown URL', () => {
    const { s, listener, fire } = scripted();
    fire.online?.();
    s.forget('https://pod/unknown');
    expect(listener).not.toHaveBeenCalled();
    fire.offline?.();
    fire.offline?.();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(s.getSnapshot().online).toBe(false);
  });
});
