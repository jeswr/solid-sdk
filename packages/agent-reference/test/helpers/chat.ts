// AUTHORED-BY Claude Opus 5.6

/**
 * A chat text without what an approval binds to: the exact terms of an offer, the exact text of an
 * email and the id of a statement. A question shows those as they are, also a value that has no
 * name, because a made-up label could hide who gets the data. The rest of the text is plain words.
 */
export function withoutExactTerms(text = ""): string {
  return text
    .replace(/(May I accept the offer from .+?\?) Terms are .+?(?= I would then deliver )/s, "$1")
    .replace(/(May I send this email to [^?]+\?).+$/s, "$1")
    .replace(/(asks for .+? statement) \(urn:[^\s)]+\)(?= for )/, "$1");
}
