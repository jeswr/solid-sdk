// AUTHORED-BY Claude Opus 5.6
/** The toolbar badge's one writer: a warning about cookie access hides the profile's own badge. */
let profile = '';
let warning = false;
let held = false;

const write = async (browser: typeof chrome) => {
  if (!held) await browser.action.setBadgeText({ text: warning ? '!' : profile });
};

/** Leave the badge as it is until the first `setCleanupBadge`. */
export function holdBadge(): void {
  held = true;
}

export function setProfileBadge(text: string, browser = chrome): Promise<void> {
  profile = text;
  return write(browser);
}

export function setCleanupBadge(failed: boolean, browser = chrome): Promise<void> {
  warning = failed;
  held = false;
  return write(browser);
}
