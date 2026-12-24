// AUTHORED-BY Claude Opus 5.6
/** Apart from the copy itself, so the shell can clear it without loading Wallet. */
export const WALLET_CACHE_PREFIX = "suite.wallet.cache.v1.";
export const walletCacheKey = (webId: string, storageUrl: string) =>
  `${WALLET_CACHE_PREFIX}${webId}\u0000${storageUrl}`;
