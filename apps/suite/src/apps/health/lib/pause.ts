// AUTHORED-BY Claude Opus 5.6
/**
 * Lets the page answer clicks and draw before a long piece of work goes on. Not with a timer: a
 * browser runs those once a minute in a tab that isn't on screen, and a long import would stand
 * still as soon as somebody looks at something else.
 */
export const pause = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
