// AUTHORED-BY Claude Opus 5.6
/**
 * rrule publishes an ES build under `module`, which bundlers use, and a UMD build under `main`,
 * which Node loads. Node cannot see named exports of that UMD build, so read the class from
 * whichever shape was loaded.
 */
import * as loaded from "rrule";

type Loaded = { RRule?: typeof loaded.RRule; default?: { RRule?: typeof loaded.RRule } };
const shape: Loaded = loaded;
export const RRule = ("RRule" in shape ? shape.RRule : shape.default?.RRule) as typeof loaded.RRule;
export type RRule = loaded.RRule;
