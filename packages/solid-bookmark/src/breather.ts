// AUTHORED-BY Claude Opus 5.6
/**
 * Lets the page draw and answer presses while a long listing is read. Answers from a cache can
 * arrive without a break between them. Not a timer: those wait a second each in a hidden tab.
 */
export function createBreather(everyMs = 50): () => Promise<void> | undefined {
  let last = Date.now();
  let resting: Promise<void> | undefined;
  return () => {
    if (!resting && Date.now() - last >= everyMs)
      resting = new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.addEventListener("message", () => {
          port1.close();
          resting = undefined;
          last = Date.now();
          resolve();
        });
        port1.start();
        port2.postMessage(null);
      });
    return resting;
  };
}
