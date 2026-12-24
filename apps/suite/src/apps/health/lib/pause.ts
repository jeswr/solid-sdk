// AUTHORED-BY Claude Opus 5.6
/** Lets the page answer clicks and draw before a long piece of work goes on. */
export const pause = () => new Promise<void>((resolve) => setTimeout(resolve));
