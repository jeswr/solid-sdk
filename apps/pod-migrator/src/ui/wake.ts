// AUTHORED-BY GPT-6.3 Astra
/** Browsers release screen locks in background tabs. Reacquire on return. */
export function keepAwake() {
  let active = true;
  let asking = false;
  let lock: WakeLockSentinel | undefined;
  const ask = async () => {
    if (document.hidden || asking || (lock && !lock.released)) return;
    asking = true;
    try {
      const held = await navigator.wakeLock?.request("screen");
      if (active) lock = held;
      else await held?.release();
    } catch {
      // Low battery and browser settings can prevent a wake lock.
    } finally {
      asking = false;
    }
  };
  document.addEventListener("visibilitychange", ask);
  void ask();
  return () => {
    active = false;
    document.removeEventListener("visibilitychange", ask);
    void lock?.release().catch(() => {});
  };
}
