// AUTHORED-BY Codex GPT-6
import {
  NATIVE_HOST_NAME,
  NATIVE_MESSAGE_LIMIT,
  type NativeResult,
  nativeRequestSchema,
  nativeResponseSchema,
} from '@jeswr/agent-vault/browser';
import { VaultRefusal } from '../shared/agent-capture';
import { installAgentCapture } from './agent-capture';
import { installAgentNotices, NoticeUpgradeRequired } from './agent-notices';

/** The worker owns one native port, keeping the vault's scheduler alive after the popup closes. */
export function installNativeVaultBridge(browser = chrome): void {
  let port: chrome.runtime.Port | undefined;
  let nextId = 0;
  let noticeSupport: Promise<boolean> | undefined;
  const pending = new Map<
    number,
    {
      type: string;
      resolve: (value: NativeResult) => void;
      reject: (refused?: boolean) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const disconnect = () => {
    const previous = port;
    port = undefined;
    noticeSupport = undefined;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject();
    }
    pending.clear();
    previous?.disconnect();
  };
  const request = (input: unknown): Promise<NativeResult> =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const failure = 'Agent vault unavailable.';
      const fail = () => reject(new VaultRefusal(failure));
      if (!input || typeof input !== 'object' || pending.size >= 16) return fail();
      const checked = nativeRequestSchema.safeParse({ ...input, id });
      if (
        !checked.success ||
        new TextEncoder().encode(JSON.stringify(checked.data)).byteLength > NATIVE_MESSAGE_LIMIT
      )
        return fail();
      try {
        if (!port) {
          port = browser.runtime.connectNative(NATIVE_HOST_NAME);
          const connected = port;
          connected.onMessage.addListener((message: unknown) => {
            if (port !== connected) return;
            const response = nativeResponseSchema.safeParse(message);
            if (!response.success) {
              disconnect();
              return;
            }
            const waiting = pending.get(response.data.id);
            if (!waiting) {
              disconnect();
              return;
            }
            pending.delete(response.data.id);
            clearTimeout(waiting.timer);
            if (response.data.ok && response.data.result.type === waiting.type)
              waiting.resolve(response.data.result);
            // The host may have written the record before it became "unavailable".
            else waiting.reject(!response.data.ok && response.data.error !== 'unavailable');
          });
          connected.onDisconnect.addListener(() => {
            // Read and discard Chrome's diagnostic; it may contain paths to the host executable.
            void browser.runtime.lastError;
            if (port === connected) disconnect();
          });
        }
        pending.set(id, {
          type: checked.data.type,
          resolve,
          reject: (refused) => (refused ? fail() : reject(new Error(failure))),
          timer: setTimeout(disconnect, 30000),
        });
        port.postMessage(checked.data);
      } catch {
        // It never left.
        fail();
        disconnect();
      }
    });
  // No generic popup-to-native proxy: all capture capabilities belong to the lease machine.
  // All host versions correlate list replies by request ID. The probe needs no active site.
  const checkSupport = async () => {
    try {
      const answer = await request({ type: 'list', site: '' });
      return answer.type === 'list' && answer.supportsNotices === true;
    } catch (error) {
      if (error instanceof VaultRefusal) return false;
      throw error;
    }
  };
  const notices = installAgentNotices(browser, async (input) => {
    const checked = noticeSupport ?? checkSupport();
    if (port) noticeSupport = checked;
    let supported: boolean;
    try {
      supported = await checked;
    } catch (error) {
      if (checked === noticeSupport) noticeSupport = undefined;
      throw error;
    }
    if (checked !== noticeSupport) throw new Error('Agent vault unavailable.');
    if (!supported) throw new NoticeUpgradeRequired();
    return request(input);
  });
  installAgentCapture(browser, async (input) => {
    const result = await request(input);
    if (result.type === 'beginLogin' || result.type === 'capture') notices.refresh();
    return result;
  });
  browser.runtime.onMessage.addListener((message: unknown, _sender, respond) => {
    if (
      message &&
      typeof message === 'object' &&
      'type' in message &&
      message.type === 'AGENT_VAULT'
    ) {
      respond({ ok: false });
    }
    return false;
  });
}
