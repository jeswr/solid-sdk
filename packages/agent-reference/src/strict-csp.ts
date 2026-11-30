// AUTHORED-BY Claude Opus 5.5
/**
 * Side-effect import for browser realms under a strict Content Security Policy. Import it
 * FIRST in each entry module (page and worker), so zod is configured before any module that
 * parses at load time is evaluated.
 */
import { useStrictCspValidation } from "./csp.js";

useStrictCspValidation();
