// AUTHORED-BY Claude Opus 5.6
import type { NativeResult, SignInNotice } from '@jeswr/agent-vault/browser';
import { VaultRefusal, type VaultRequest } from '../shared/agent-capture';
import { AGENT_NOTICES_PORT, type NoticesView, noticesIntent } from '../shared/agent-notices';

/** Lists the sign-ins that reached the vault, and passes on what the person decides about them. */
export function installAgentNotices(
  browser: typeof chrome,
  transport: (request: VaultRequest) => Promise<NativeResult>,
): { refresh(): void } {
  const open = new Set<() => void>();
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== AGENT_NOTICES_PORT) return;
    if (
      port.sender?.id !== browser.runtime.id ||
      port.sender.tab ||
      port.sender.url !== browser.runtime.getURL('popup/popup.html')
    ) {
      port.disconnect();
      return;
    }
    let notices: readonly SignInNotice[] = [];
    let deciding: string | undefined;
    let closed = false;
    /** Only the newest list may be shown. */
    let asked = 0;
    const show = (message: string) => {
      if (!closed) port.postMessage({ notices, message, deciding } satisfies NoticesView);
    };
    const load = async (message = '') => {
      const ask = ++asked;
      try {
        const result = await transport({ type: 'notices' });
        if (ask !== asked) return;
        if (result.type !== 'notices') throw new Error('Unexpected answer.');
        notices = result.notices;
        show(message);
      } catch {
        if (ask !== asked) return;
        // An old list could offer a decision that was made already.
        notices = [];
        show(message || 'Your vault could not be asked about new sign-ins.');
      }
    };
    const decide = async (entry: string, approve: boolean) => {
      const notice = notices.find((n) => n.entry === entry);
      if (!notice || deciding) return;
      deciding = entry;
      show(approve ? 'Approving…' : 'Refusing…');
      let message: string;
      try {
        const { site, persona } = notice;
        const result = await transport({ type: 'decide', site, persona, entry, approve });
        if (result.type !== 'decide') throw new Error('Unexpected answer.');
        message = approve
          ? 'Approved.'
          : result.ended
            ? `Refused. This sign-in to ${site} is gone from your vault, so no new task can use it. A task that is already running may use it until it ends. Sign out on the site too if you don’t know this sign-in.`
            : 'Refused. It was no longer in your vault.';
      } catch (error) {
        message =
          error instanceof VaultRefusal
            ? 'Your vault did not accept this. The list may have changed.'
            : 'Your vault did not confirm. Check the list before you try again.';
      }
      deciding = undefined;
      await load(message);
    };
    const refresh = () => {
      if (!deciding) void load();
    };
    open.add(refresh);
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      closed = true;
      open.delete(refresh);
    });
    port.onMessage.addListener((input: unknown) => {
      const intent = noticesIntent(input);
      if (!intent || closed) return;
      if (intent.type === 'load') refresh();
      else void decide(intent.entry, intent.approve);
    });
  });
  return {
    refresh: () => {
      for (const refresh of open) refresh();
    },
  };
}
