// AUTHORED-BY Codex GPT-6.1-Sol
export const CAPTURE_CLEANUP_KEY = 'agentCaptureCleanup';

/** Display-only, durable notice. Permission cleanup never depends on this marker. */
export async function captureCleanupPending(storage: typeof chrome.storage): Promise<boolean> {
  const values = await storage.local.get(CAPTURE_CLEANUP_KEY);
  return values[CAPTURE_CLEANUP_KEY] !== undefined;
}

export async function markCaptureCleanup(storage: typeof chrome.storage) {
  await storage.local.set({ [CAPTURE_CLEANUP_KEY]: true });
}

const PROMPT_KEY = 'agentCapturePrompt';

/** Whether a cookie prompt may still be open that a former worker allowed. */
export async function promptOutstanding(storage: typeof chrome.storage): Promise<boolean> {
  return (await storage.session.get(PROMPT_KEY))[PROMPT_KEY] !== undefined;
}

/** Written before a popup may ask. It outlives the worker, but not the browser and its prompts. */
export async function markPrompt(storage: typeof chrome.storage) {
  await storage.session.set({ [PROMPT_KEY]: true });
}

export async function clearPrompt(storage: typeof chrome.storage) {
  await storage.session.remove(PROMPT_KEY);
}

/** Clear the notice only after cookie authority is verified absent. */
export async function clearCaptureCleanup(storage: typeof chrome.storage) {
  await storage.local.remove(CAPTURE_CLEANUP_KEY);
}
