// AUTHORED-BY Claude Opus 5.6
/** The toolbar badge's one writer: a warning about cookie access hides the profile's own badge. */
let profile = '';
let warning = false;

const write = (browser: typeof chrome) =>
  browser.action.setBadgeText({ text: warning ? '!' : profile });

export function setProfileBadge(text: string, browser = chrome): Promise<void> {
  profile = text;
  return write(browser);
}

export function setCleanupBadge(failed: boolean, browser = chrome): Promise<void> {
  warning = failed;
  return write(browser);
}
