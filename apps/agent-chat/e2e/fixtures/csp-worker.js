// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
const workerEntry = new URL(self.location.href).searchParams.get("entry");
if (!workerEntry) throw new Error("Expected the built engine worker entry");
await import(workerEntry);

let blocked = false;
try {
  // biome-ignore lint/security/noGlobalEval: The smoke harness checks that CSP blocks this literal.
  eval("1 + 1");
} catch (error) {
  if (!(error instanceof EvalError)) throw error;
  blocked = true;
}
self.postMessage({ type: "probe", blocked });
