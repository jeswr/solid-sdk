// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Chrome opens the provider's window itself. Only claim a popup when its first address
 * matches this exact authorization request, including its per-attempt state.
 */
export function watchProviderWindow(
  found: ((windowId: number) => void) | undefined,
  authorizationUrl: string,
): {
  stop(): void;
  close(): void;
} {
  let windowId: number | undefined;
  let closing = false;
  let stopped = false;
  const close = (): void => {
    closing = true;
    if (windowId !== undefined) void chrome.windows.remove(windowId).catch(() => {});
  };
  const look = async (tab: chrome.tabs.Tab): Promise<void> => {
    if (tab.openerTabId !== undefined || (tab.pendingUrl || tab.url) !== authorizationUrl) return;
    const window = await chrome.windows.get(tab.windowId).catch(() => undefined);
    if (stopped || windowId !== undefined || window?.type !== 'popup') return;
    windowId = tab.windowId;
    // Cancelled just before the window opened.
    if (closing) close();
    else found?.(windowId);
  };
  chrome.tabs?.onCreated?.addListener(look);
  return {
    close,
    stop: () => {
      stopped = true;
      chrome.tabs?.onCreated?.removeListener?.(look);
    },
  };
}
