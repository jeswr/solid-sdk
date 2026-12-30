// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * `resolveWebIdKey` brings a fetch for Node with it, which a browser bundle can't hold. No program
 * in a browser offers trust roots yet, so there no key is read from a WebID document (fail closed).
 */
export const resolveWebIdKey: typeof import("@jeswr/solid-vc").resolveWebIdKey = async () =>
  undefined;
