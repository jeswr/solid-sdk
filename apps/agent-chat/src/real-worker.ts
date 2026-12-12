// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
/** The worker asset is served with a narrower CSP than the test-real document. */
export function createRealWorker() {
  const workerUrl = document.querySelector<HTMLMetaElement>('meta[name="errand-worker"]')?.content;
  if (!workerUrl) throw new Error("The test mode worker URL is missing.");
  const entry = new URL(workerUrl, location.href);
  if (entry.origin !== location.origin)
    throw new Error("The test mode worker must be same-origin.");
  return new Worker(entry.href, { type: "module" });
}
