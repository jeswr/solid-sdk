// AUTHORED-BY Claude Opus 5.6
import type { NativeResult, SignInNotice } from '@jeswr/agent-vault/browser';
import { VaultRefusal, type VaultRequest } from '../shared/agent-capture';
import { AGENT_NOTICES_PORT, type NoticesView, noticesIntent } from '../shared/agent-notices';

export class NoticeUpgradeRequired extends Error {}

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
    // Only the worker chooses the page boundary, from the last row it showed.
    let boundaries: readonly Pick<SignInNotice, 'capturedAt' | 'entry'>[] = [];
    let more = false;
    let deciding: string | undefined;
    let decisionMessage = '';
    let closed = false;
    /** Only the newest list may be shown. */
    let asked = 0;
    const show = (message: string) => {
      if (!closed)
        port.postMessage({
          notices,
          message,
          deciding,
          page: boundaries.length + 1,
          more,
        } satisfies NoticesView);
    };
    const load = async (pages: typeof boundaries = []) => {
      const ask = ++asked;
      const after = pages.at(-1);
      try {
        const result = await transport({ type: 'notices', ...(after && { after }) });
        if (ask !== asked) return;
        if (result.type !== 'notices') throw new Error('Unexpected answer.');
        notices = result.notices;
        boundaries = pages;
        more = result.more === true;
        show(
          result.incomplete
            ? `${decisionMessage} Some accounts could not be read. This list is incomplete.`.trim()
            : decisionMessage,
        );
      } catch (error) {
        if (ask !== asked) return;
        // An old list could offer a decision that was made already.
        notices = [];
        boundaries = [];
        more = false;
        const reason =
          error instanceof NoticeUpgradeRequired
            ? 'Update the native vault host to review new sign-ins.'
            : 'Your vault could not be asked about new sign-ins.';
        show(`${decisionMessage} ${reason}`.trim());
      }
    };
    const decide = async (entry: string, approve: boolean) => {
      const notice = notices.find((n) => n.entry === entry);
      if (!notice || deciding) return;
      deciding = entry;
      ++asked;
      show(approve ? 'Approving…' : 'Refusing…');
      try {
        const { site, persona } = notice;
        const result = await transport({ type: 'decide', site, persona, entry, approve });
        if (result.type !== 'decide') throw new Error('Unexpected answer.');
        decisionMessage = approve
          ? 'Approved.'
          : result.ended
            ? `Refused. The saved sign-in to ${site} for ${notice.label} (${persona}) was removed. Another persona may still have this sign-in. The current agent stops tasks using this sign-in at the next check. Requests already sent may finish. Sign out on the site too if you don’t know this sign-in.`
            : 'Refused. The notice was removed.';
      } catch (error) {
        decisionMessage =
          error instanceof VaultRefusal
            ? 'Your vault did not accept this. The list may have changed.'
            : 'Your vault did not confirm. Check the list before you try again.';
      }
      deciding = undefined;
      await load(boundaries);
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
      if (!intent || closed || deciding) return;
      if (intent.type === 'decide') void decide(intent.entry, intent.approve);
      else if (intent.type === 'load') refresh();
      else if (intent.type === 'newer' && boundaries.length) void load(boundaries.slice(0, -1));
      else if (intent.type === 'older' && more) {
        const last = notices.at(-1);
        if (last) void load([...boundaries, { capturedAt: last.capturedAt, entry: last.entry }]);
      }
    });
  });
  return {
    refresh: () => {
      for (const refresh of open) refresh();
    },
  };
}
