// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Chrome can follow redirects before it announces the popup. A fresh fragment directive
 * follows the browser through those redirects without going to the server or reusing
 * any sign-in secrets. A same-site popup alone is never enough to claim a window.
 */
export function watchProviderWindow(
  found: ((windowId: number) => void) | undefined,
  authorizationUrl: string,
): {
  readonly url: string;
  stop(): void;
  close(): void;
} {
  const provider = new URL(authorizationUrl);
  const marker = found && !provider.hash ? `#:~:solid-window=${crypto.randomUUID()}` : '';
  let windowId: number | undefined;
  let closing = false;
  let stopped = false;
  const loading = new Set<number>();
  const close = (): void => {
    closing = true;
    if (windowId !== undefined) void chrome.windows.remove(windowId).catch(() => {});
  };
  const look = async (tab: chrome.tabs.Tab, first = true): Promise<void> => {
    const address = tab.pendingUrl || tab.url;
    if (stopped || windowId !== undefined || tab.openerTabId !== undefined || !address) return;
    let exact = address === authorizationUrl;
    if (!exact) {
      if (!marker || !URL.canParse(address)) return;
      const url = new URL(address);
      if (url.origin !== provider.origin) return;
      exact = url.hash === marker;
      if (!exact && first && tab.id !== undefined && tab.status === 'loading') loading.add(tab.id);
    }
    const window = await chrome.windows.get(tab.windowId).catch(() => undefined);
    if (stopped || windowId !== undefined || window?.type !== 'popup') return;
    // The provider may have replaced the first page before Chrome assigned a tab id.
    // Check the isolated script in this popup only. During navigation the message
    // port can close, so allow one more try when this new tab finishes loading.
    if (!exact) {
      if (tab.id === undefined) return;
      const marked = await chrome.tabs
        .sendMessage(
          tab.id,
          { type: 'SOLID_PROVIDER_WINDOW', origin: provider.origin, marker },
          { frameId: 0 },
        )
        .catch(() => false);
      if (stopped || windowId !== undefined || marked !== true) return;
    }
    windowId = tab.windowId;
    // Cancelled just before the window opened.
    if (closing) close();
    else found?.(windowId);
  };
  const updated = (id: number, change: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
    if (change.status === 'complete' && loading.delete(id)) return look(tab, false);
  };
  const removed = (id: number) => loading.delete(id);
  chrome.tabs?.onCreated?.addListener(look);
  chrome.tabs?.onUpdated?.addListener(updated);
  chrome.tabs?.onRemoved?.addListener(removed);
  return {
    url: authorizationUrl + marker,
    close,
    stop: () => {
      stopped = true;
      chrome.tabs?.onCreated?.removeListener?.(look);
      chrome.tabs?.onUpdated?.removeListener?.(updated);
      chrome.tabs?.onRemoved?.removeListener?.(removed);
    },
  };
}
