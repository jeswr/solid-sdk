// AUTHORED-BY Claude Opus 5.6
type Loader = (...args: never[]) => Promise<unknown>;

/**
 * The demo's sample check reads a whole collection just before the app's first view reads it
 * again. Hand `store` to the check and call `take()` for the view: it returns what the check
 * read with `method`, or reads now when there was no check or the check went on to change
 * something through any other method. The result is lent once; every later load is fresh.
 */
export function lendFirstLoad<K extends string, S extends object & Record<K, Loader>>(
  store: S,
  method: K,
): { store: S; take: () => ReturnType<S[K]> } {
  let lent: ReturnType<S[K]> | undefined;
  const observed = new Proxy(store, {
    get(target, key) {
      // Read from the target itself: stores have getters and methods that need their own `this`.
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        lent = undefined;
        const result: unknown = value.apply(target, args);
        if (key === method) lent = result as ReturnType<S[K]>;
        return result;
      };
    },
  });
  return {
    store: observed,
    take() {
      const first = lent ?? (store[method]() as ReturnType<S[K]>);
      lent = undefined;
      return first;
    },
  };
}
