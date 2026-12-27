// AUTHORED-BY Claude Opus 5.6
/**
 * Chrome opens the provider's window itself and doesn't say which one it is. While a sign-in is
 * under way it is the popup window that appears with a web page in it and that no tab opened.
 */
export function watchProviderWindow(found: ((windowId: number) => void) | undefined): {
  stop(): void;
  close(): void;
} {
  let windowId: number | undefined;
  let closing = false;
  const close = (): void => {
    closing = true;
    if (windowId !== undefined) void chrome.windows.remove(windowId).catch(() => {});
  };
  const look = async (tab: chrome.tabs.Tab): Promise<void> => {
    if (tab.openerTabId !== undefined || !/^https?:/.test(tab.url || tab.pendingUrl || '')) return;
    const window = await chrome.windows.get(tab.windowId).catch(() => undefined);
    if (windowId !== undefined || window?.type !== 'popup') return;
    windowId = tab.windowId;
    // Cancelled just before the window opened.
    if (closing) close();
    else found?.(windowId);
  };
  chrome.tabs?.onCreated?.addListener(look);
  return { close, stop: () => chrome.tabs?.onCreated?.removeListener?.(look) };
}
