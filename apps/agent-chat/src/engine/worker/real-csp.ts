// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)

const failure = "The test mode worker's Content Security Policy could not be verified.";

export async function verifyWorkerPolicy(
  origins: readonly string[],
  events: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  fetchProbe: typeof fetch = globalThis.fetch,
  timeout = 1500,
): Promise<void> {
  const unique = [...new Set(origins.map((url) => new URL(url).origin))];
  await Promise.all(
    unique.map(async (origin) => {
      const probe = new URL("/.well-known/errand-worker-csp-probe", origin);
      const controller = new AbortController();
      let seen!: () => void;
      const violation = new Promise<true>((resolve) => {
        seen = () => resolve(true);
      });
      const onViolation = (event: Event) => {
        const { effectiveDirective, blockedURI, disposition } =
          event as SecurityPolicyViolationEvent;
        if (
          effectiveDirective === "connect-src" &&
          disposition === "enforce" &&
          URL.parse(blockedURI)?.origin === origin
        )
          seen();
      };
      events.addEventListener("securitypolicyviolation", onViolation);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const expired = new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), timeout);
        });
        const result = fetchProbe(probe, {
          mode: "no-cors",
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          redirect: "error",
          signal: controller.signal,
        }).then(
          () => false as const,
          () => violation,
        );
        if (!(await Promise.race([result, expired]))) throw new Error(failure);
      } finally {
        clearTimeout(timer);
        events.removeEventListener("securitypolicyviolation", onViolation);
        controller.abort();
      }
    }),
  );
}
