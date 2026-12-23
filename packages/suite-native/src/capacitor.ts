// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { registerPlugin, SystemBars } from "@capacitor/core";
import type { AppPlugin, SystemBarsPlugin } from "./app.js";
import type { AuthSessionPlugin } from "./auth-session.js";
import type { PdfPreviewPlugin } from "./pdf-preview.js";
import type { NativePushPlugin } from "./push.js";
import type { SecureStorePlugin } from "./secure-store.js";
import type { SharePlugin } from "./share.js";
import type { ShareIntakePlugin } from "./share-intake.js";
import type { ShareStagingPlugin } from "./share-staging.js";

/**
 * Native bindings. Import this subpath only in code that runs inside the app shell.
 *
 * Each binding is a Capacitor plugin proxy that answers every property name, `then` included,
 * so it looks like a thenable (sst-swjn). Never return one from an async function, resolve a
 * promise with it, or `await` it: `await` calls `then()`, which rejects with
 * "<Plugin>.then() is not implemented" (MOB-07 on Android). Hand callers a plain object whose
 * methods delegate to the proxy instead, as apps/suite's solid-backend.ts does for
 * `authSessionPlugin`.
 */
export const authSessionPlugin = registerPlugin<AuthSessionPlugin>("SuiteAuthSession");
export const shareIntakePlugin = registerPlugin<ShareIntakePlugin>("SuiteShareIntake");
export const shareStagingPlugin = registerPlugin<ShareStagingPlugin>("SuiteShareStaging");
/** The Drive "Open PDF" handoff (MOB-P3 E5). */
export const filesPlugin = registerPlugin<PdfPreviewPlugin>("SuiteFiles");
export const secureStorePlugin = registerPlugin<SecureStorePlugin>("SuiteSecureStore");
/** The `@capacitor/share` native plugin, registered by name so the suite needs no extra package. */
export const sharePlugin = registerPlugin<SharePlugin>("Share");

export const pushPlugin = registerPlugin<NativePushPlugin>("SuitePush");
/** The `@capacitor/app` native plugin, registered by name so the suite needs no extra package. */
export const appPlugin = registerPlugin<AppPlugin>("App");
/** Capacitor registers this one itself; registering it again would only log a warning. */
export const systemBarsPlugin = SystemBars as SystemBarsPlugin;
