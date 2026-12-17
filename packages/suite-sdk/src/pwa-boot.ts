// AUTHORED-BY Claude Opus 5.5
// No client directive: a server-rendered root layout imports the script text as a value.

/**
 * The window property through which {@link INSTALL_PROMPT_BOOT_SCRIPT} hands an early prompt to
 * the store: `{ take(): Event | null }`.
 */
export const EARLY_INSTALL_PROMPT_KEY = "__suiteEarlyInstallPrompt";

/**
 * An inline script for the document head. `beforeinstallprompt` can fire before the app hydrates
 * and its root provider calls `installPrompt.start`; the script holds that event (and drops it on
 * `appinstalled`) until `start` takes it over, then removes its own listeners. A constant, so a
 * Content-Security-Policy can pin its hash.
 */
export const INSTALL_PROMPT_BOOT_SCRIPT = `(function(w){var e=null;function c(v){v.preventDefault();e=v}function i(){e=null}w.addEventListener("beforeinstallprompt",c);w.addEventListener("appinstalled",i);w.${EARLY_INSTALL_PROMPT_KEY}={take:function(){w.removeEventListener("beforeinstallprompt",c);w.removeEventListener("appinstalled",i);var v=e;e=null;return v}}})(window);`;
