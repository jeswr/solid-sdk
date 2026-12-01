// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
