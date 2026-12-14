// AUTHORED-BY Claude Opus 5.5

/**
 * Explicit resource management (`using`, `Disposable`) needs `Symbol.dispose` and
 * `Symbol.asyncDispose`. TypeScript compiles `using` to a helper that throws
 * "Symbol.dispose is not defined." when the engine lacks them (Android System WebView 124),
 * and an object literal keyed by `[Symbol.dispose]` would otherwise get the key "undefined".
 * Every code path that disposes, or builds a disposable, calls this first, so pages, workers
 * and service workers on such engines work without a host polyfill. The symbols are the
 * registered `Symbol.for("Symbol.dispose")`/`Symbol.for("Symbol.asyncDispose")`, so a host
 * that defines them the same way (as the suite app does) agrees with this package. Engines
 * with the built-ins are left untouched.
 */
export function ensureDisposeSymbols(target: SymbolConstructor = Symbol): void {
  for (const name of ["dispose", "asyncDispose"] as const) {
    if (typeof target[name] === "symbol") continue;
    Object.defineProperty(target, name, {
      value: Symbol.for(`Symbol.${name}`),
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }
}
