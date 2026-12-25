// AUTHORED-BY Claude Opus 5.6
/** Whose photos they are: another account must never upload them. */
interface Account {
  readonly webId: string;
  readonly storageUrl: string;
}
/** Long enough to finish saving something first, and short enough not to surprise anyone. */
export const HAND_OVER_MS = 30_000;
/** What a page that loads afresh finds: it has lost the files, and can say so. */
const NOTE = "suite.photos.handed-over.v1";
/** A fresh page can take a while to load on a phone. */
const NOTE_MS = 120_000;
const keyOf = ({ webId, storageUrl }: Account) => `${webId}\u0000${storageUrl}`;

let waiting: { files: File[]; key: string; timer: ReturnType<typeof setTimeout> } | undefined;

function setNote(key: string | undefined): void {
  try {
    if (key) sessionStorage.setItem(NOTE, JSON.stringify({ key, until: Date.now() + NOTE_MS }));
    else sessionStorage.removeItem(NOTE);
  } catch {
    // Without storage a lost choice can't be told from none.
  }
}
function hasNote(key: string): boolean {
  try {
    const note = JSON.parse(sessionStorage.getItem(NOTE) ?? "null");
    return note?.key === key && note.until > Date.now();
  } catch {
    return false;
  }
}

/**
 * Files chosen on another page, for Photos to upload as soon as it opens. When it doesn't open,
 * they are given up and `onGivenUp` is called.
 */
export function handOverPhotos(
  files: readonly File[],
  account: Account,
  onGivenUp: () => void,
): void {
  clearTimeout(waiting?.timer);
  const key = keyOf(account);
  const timer = setTimeout(() => {
    waiting = undefined;
    setNote(undefined);
    onGivenUp();
  }, HAND_OVER_MS);
  waiting = { files: [...files], key, timer };
  setNote(key);
}

/** Takes the files, so that they are uploaded once. `lost` when the page loaded afresh instead. */
export function takeHandedOver(account: Account): { files: File[]; lost: boolean } {
  const key = keyOf(account);
  const files = waiting?.key === key ? waiting.files : [];
  const lost = !waiting && hasNote(key);
  clearTimeout(waiting?.timer);
  waiting = undefined;
  setNote(undefined);
  return { files, lost };
}
