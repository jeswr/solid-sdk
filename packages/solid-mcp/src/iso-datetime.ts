// AUTHORED-BY Claude Opus 5.5
import { z } from "zod";

const DATE =
  "(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))";
const TIME = "(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?";
const OFFSET = "([+-](?:[01]\\d|2[0-3]):[0-5]\\d)";

/**
 * `z.iso.datetime({ offset: true })` with zod 4.4's grammar, where seconds are optional.
 * zod 4.6 requires seconds whenever a time carries `Z` or an offset (RFC 3339). Tool
 * callers and pod data that already send or hold minute-precision instants such as
 * `2026-01-01T10:00Z` keep validating, and the advertised JSON Schema keeps its pattern.
 */
export function offsetDateTime() {
  const pattern = new RegExp(`^${DATE}T(?:${TIME}(?:Z|${OFFSET}))$`);
  // zod's public params omit `pattern`, but $ZodISODateTime keeps a supplied one.
  return z.iso.datetime({ offset: true, pattern } as z.core.$ZodISODateTimeParams);
}
