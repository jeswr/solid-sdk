// AUTHORED-BY Claude Opus 5.6
/** A stand-in for the browser's address, so that Media can be moved around in without Next. */
const listeners = new Set<() => void>();
const go = (href: string) => {
  address.current = href;
  for (const listener of listeners) listener();
};
export const address = {
  current: "/media",
  push: go,
  replace: go,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
