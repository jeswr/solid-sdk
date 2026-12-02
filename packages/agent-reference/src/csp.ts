// AUTHORED-BY Claude Opus 5.5
import { config as zodConfig } from "zod";

/**
 * For a browser host under a strict Content Security Policy (no `unsafe-eval`): turn off
 * zod's compiled validators, so its `new Function` probe never runs and no
 * `securitypolicyviolation` is reported. Validation results are unchanged. Call it in every
 * realm (page and worker) before any message is parsed. Kept in its own module so a page can
 * call it without loading the engine host.
 */
export function useStrictCspValidation(): void {
  zodConfig({ jitless: true });
}
