// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
const writes = new Map<string, Promise<unknown>>();

/** Run writes to a single key in order, independently of other keys and earlier failures. */
export function serializeWrite<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = writes.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  writes.set(key, next);
  const release = () => {
    if (writes.get(key) === next) writes.delete(key);
  };
  next.then(release, release);
  return next;
}
