// AUTHORED-BY Claude Opus 5.6
/** Import first: dates in the reader's own format come out as a British reader sees them,
 * whatever this machine's language is. */
const Native = Intl.DateTimeFormat;

Intl.DateTimeFormat = new Proxy(Native, {
  construct: (target, [locale, options]: ConstructorParameters<typeof Native>) =>
    new target(locale ?? "en-GB", options),
});
