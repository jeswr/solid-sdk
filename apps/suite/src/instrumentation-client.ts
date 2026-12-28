// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { config } from "zod/v4/core";
import { type CodeLoader, retryCode } from "./lib/retry-code";
import { ensureDisposeSymbols } from "./lib/symbol-dispose";
import { settleAfterLoad, watchLayers } from "./shell/lib/back-layer";
import { watchHistory } from "./shell/lib/leave-warning";
import { watchScroll } from "./shell/scroll-memory";

// webpack's own runtime, which it puts in place of this name.
// biome-ignore lint/style/useNamingConvention: the name is webpack's.
declare const __webpack_require__: CodeLoader | undefined;

// Next runs this before any application module. Zod checks for JIT support with
// `Function("")` when it builds an object schema; the native export's CSP has no
// 'unsafe-eval', so that probe would raise a script-src violation on launch. Interpreted
// parsing gives the same results without it.
config({ jitless: true });

// Sign-in code uses `using`; older WebViews (Android System WebView 124) lack the
// disposal symbols it needs. Define them before any application module runs.
ensureDisposeSymbols();

if (typeof __webpack_require__ !== "undefined") retryCode(__webpack_require__);

// The question about unsaved work must hear Back before Next's router does, and Chrome runs
// these listeners in the order they were added. This module runs before the router starts.
watchHistory();
// After it: Back closes the preview or sheet on top, and the router need not hear of that.
watchLayers();
// Then this: only a Back that leaves the page returns a list to where the person left it.
watchScroll();
settleAfterLoad();
