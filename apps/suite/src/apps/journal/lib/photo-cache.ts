// AUTHORED-BY Claude Opus 5.6
const LIMIT = 48 * 1024 * 1024;

/**
 * Photos already read stay at hand while the page is open, so scrolling back or opening an
 * entry doesn't fetch them again. A photo's address never gets another picture.
 */
export function createPhotoCache(read: (url: string) => Promise<Blob>, limit = LIMIT) {
  const kept = new Map<string, { blob: Promise<Blob>; size: number }>();
  let total = 0;
  return (url: string): Promise<Blob> => {
    const before = kept.get(url);
    if (before) {
      // Back to the end of the queue: the photo looked at longest ago goes first.
      kept.delete(url);
      kept.set(url, before);
      return before.blob;
    }
    const item = { blob: read(url), size: 0 };
    kept.set(url, item);
    item.blob.then(
      ({ size }) => {
        item.size = size;
        total += size;
        for (const [key, old] of kept) {
          if (total <= limit) return;
          if (!old.size) continue;
          total -= old.size;
          kept.delete(key);
        }
      },
      () => kept.delete(url),
    );
    return item.blob;
  };
}
