// AUTHORED-BY Claude Opus 5.6
// A page asks for its saved sign-in from its first script. Those reads must all be answered,
// however they fall around the moment the new page is first drawn (sst-5rq8).
window.__e2e = {
  page: "early-read",
  href: location.href,
  documentId: crypto.randomUUID(),
  done: false,
  answered: 0,
  failures: [],
  drawnAfter: null,
};
(() => {
  const state = window.__e2e;
  if (location.search.startsWith("?silent=")) {
    addEventListener("load", () => {
      state.done = true;
    });
    return;
  }
  let reading = true;
  const reader = async (index) => {
    while (reading) {
      try {
        await window.Capacitor.nativePromise("SuiteSecureStore", "get", {
          key: `p4-e2e:early-${index}`,
        });
        state.answered++;
      } catch (error) {
        state.failures.push(`${error?.code ?? error} after ${Math.round(performance.now())} ms`);
      }
    }
  };
  const readers = [0, 1, 2, 3].map(reader);
  const stop = async () => {
    reading = false;
    await Promise.all(readers);
    state.done = true;
  };
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      state.drawnAfter = Math.round(performance.now());
      // The driver ends a paused round itself, once Android has paused the app a few times.
      if (location.search.startsWith("?paused=")) window.__e2eStopReading = stop;
      // Android reports the first drawing to the app a little after it happens.
      else setTimeout(stop, 750);
    }),
  );
})();
