// AUTHORED-BY Claude Opus 5.6
/**
 * Form filling in one page. The worker registers this script only while somebody is signed in
 * (background/formfill-register.ts), so a page carries none of it otherwise.
 */
import { isValidClientIdUrl } from '../background/core/origin-policy';
import { installFormFill } from './formfill-controller';

declare global {
  /** Set in the extension's isolated world, which the page cannot see. */
  var solidFormFillStop: (() => void) | undefined;
}

// Signing in adds the script to pages already open, where it may be running. Nothing can be
// filled on a page without a secure address, so such a page is left alone.
globalThis.solidFormFillStop?.();
globalThis.solidFormFillStop = isValidClientIdUrl(window.location.href)
  ? installFormFill(window)
  : undefined;
