// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** If-Match needs one exact version. A wildcard or a list could overwrite someone else's edit. */
export function strongETag(value: string | null | undefined): value is string {
  return typeof value === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value);
}
