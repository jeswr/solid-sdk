// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Apart from the copy itself, so the shell can clear it without loading Wallet. */
export const WALLET_CACHE_PREFIX = "suite.wallet.cache.v1.";
export const walletCacheKey = (webId: string, storageUrl: string) =>
  `${WALLET_CACHE_PREFIX}${webId}\u0000${storageUrl}`;

/** A view setting, separate from keeping a readable copy of the cards. */
export const WALLET_ARCHIVE_PREFIX = "suite.wallet.archive.v1.";
export const walletArchiveKey = (webId: string, storageUrl: string) =>
  `${WALLET_ARCHIVE_PREFIX}${webId}\u0000${storageUrl}`;

export const WALLET_FILES_PREFIX = "suite.wallet.files.v1:";
export const walletFilesDatabase = (key: string) =>
  WALLET_FILES_PREFIX + JSON.stringify(key.slice(WALLET_CACHE_PREFIX.length).split("\u0000"));

/** Also works where the browser cannot list its databases. Each transaction closes its handle. */
export function removeWalletCopy(storage: Pick<Storage, "removeItem"> | null, key: string) {
  try {
    storage?.removeItem(key);
  } finally {
    try {
      indexedDB.deleteDatabase(walletFilesDatabase(key));
    } catch {
      // Private browsing may block IndexedDB. Without the card list no file can be opened.
    }
  }
}
