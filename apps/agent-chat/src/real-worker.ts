// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
/** The blob worker inherits the test-real document's CSP, including its connection policy. */
export function createRealWorker() {
  const workerUrl = document.querySelector<HTMLMetaElement>('meta[name="errand-worker"]')?.content;
  if (!workerUrl) throw new Error("The test mode worker URL is missing.");
  const entry = new URL(workerUrl, location.href);
  if (entry.origin !== location.origin)
    throw new Error("The test mode worker must be same-origin.");
  const source = new Blob([`import ${JSON.stringify(entry.href)};`], { type: "text/javascript" });
  const url = URL.createObjectURL(source);
  try {
    return new Worker(url, { type: "module" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
