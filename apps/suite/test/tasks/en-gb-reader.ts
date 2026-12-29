// AUTHORED-BY Claude Opus 5.6
/** Import for its effect: the reader's own date format is British, whatever machine runs the test. */
const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
  return { ...resolvedOptions.call(this), locale: "en-GB" };
};
