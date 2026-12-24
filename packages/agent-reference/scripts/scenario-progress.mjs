// AUTHORED-BY Claude Opus 5.6
// Progress lines and time limits for scripts/run-scenarios.mjs.

const DEFAULT_LIMIT_S = 600;
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** The limit for one scenario configuration in milliseconds; 0 means none. */
export function scenarioTimeout(argv, { recording = false } = {}) {
  const given = argv.find((arg) => arg.startsWith("--scenario-timeout="))?.slice(19);
  if (given === undefined) return recording ? 0 : DEFAULT_LIMIT_S * 1000;
  const limit = Number(given);
  // setTimeout fires at once above 2^31-1 ms.
  if (given.trim() === "" || !Number.isFinite(limit) || limit < 0 || limit * 1000 >= 2 ** 31)
    throw new Error(`--scenario-timeout needs a number of seconds, 0 for no limit: "${given}"`);
  return limit * 1000;
}

/** Prints one numbered line for each configuration as it ends. */
export function startRun(total, { log = console.log, now = () => performance.now() } = {}) {
  let ended = 0;
  return {
    begin({ id, configuration }) {
      const started = now();
      let open = true;
      const line = (outcome) => {
        if (!open) return;
        open = false;
        log(
          `[${++ended}/${total}] ${id} (${configuration ?? "baseline"}): ${outcome} ${seconds(now() - started)}`,
        );
      };
      return {
        finished: (error) => line(error ? "failed after" : "done in"),
        overran(limitMs) {
          line("stopped after");
          return `took longer than the limit of ${limitMs / 1000} s; raise it with --scenario-timeout=<seconds>`;
        },
      };
    },
  };
}

/**
 * Settles as `promise` does, or rejects with `message()` after `limitMs`. In one process the
 * limit takes effect only when the work next yields: a worker (`--jobs` above 1) is killed.
 */
export async function within(promise, limitMs, message) {
  if (!limitMs) return promise;
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message())), limitMs);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}
