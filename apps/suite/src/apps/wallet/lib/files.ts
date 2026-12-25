// AUTHORED-BY Claude Opus 5.6
import { podScopedUrl } from "@jeswr/guarded-fetch";
import type { WalletRecord } from "@jeswr/solid-wallet";

const decoded = (path: string) =>
  path.replace(/%([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
/** What an address leads to, however it was written: without escapes, query or fragment. */
const target = (link: string) => {
  const { host, pathname } = new URL(link);
  return host + decoded(pathname);
};
/** Whether two links lead to one file. */
export const sameFile = (one: string | undefined, other: string | undefined): boolean =>
  one === other ||
  (!!one && !!other && URL.canParse(one) && URL.canParse(other) && target(one) === target(other));
/**
 * The address of a file straight inside `folder`, the only place where Wallet deletes any.
 * Letters and digits that needn't be escaped aren't, as the pod itself writes them.
 */
export function walletFile(folder: string, link: string): string | undefined {
  const file = podScopedUrl(folder, link, { allowRoot: false });
  if (!file || !/^[^/?#]+$/.test(file.slice(folder.length))) return undefined;
  return file.replace(/%[0-9a-f]{2}/gi, (code) =>
    /[\w.~-]/.test(decoded(code)) ? decoded(code) : code,
  );
}
/** Why a card's file stays in the pod when the card loses it, as far as is known beforehand. */
export function whyFileStays(
  card: Pick<WalletRecord, "url"> & { file: string },
  { items, skippedRecords }: { items: readonly WalletRecord[]; skippedRecords?: number },
  storageUrl: string,
): string | undefined {
  if (!walletFile(new URL("wallet/files/", storageUrl).href, card.file))
    return "it is kept outside Wallet's folder";
  if (items.some(({ url, file }) => url !== card.url && sameFile(file, card.file)))
    return "another card uses it";
  return skippedRecords ? "a card that can't be read may use it" : undefined;
}
