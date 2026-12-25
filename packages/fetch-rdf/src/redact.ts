// AUTHORED-BY Codex GPT-6.1-Sol

export function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    if (!url.username && !url.password && !value.includes("?") && !value.includes("#"))
      return value;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return (value.split(/[?#]/, 1)[0] ?? "").replace(/(\/\/)[^/]*@/, "$1");
  }
}

/** Longest error text kept. A parser quotes the text it rejects, up to the whole body. */
const MAX_TEXT = 16 * 1024;

export function redactText(value: string): string {
  let text = value;
  if (value.length > MAX_TEXT) {
    // Drop the word at the cut: part of a URL could no longer be recognised and redacted.
    let end = MAX_TEXT;
    while (end > 0 && !/[\s<>"'`]/.test(value.charAt(end - 1))) end--;
    text = `${value.slice(0, end)}…`;
  }
  return text.replace(/[^\s<>"'`]+/g, redactWord);
}

/** Redact from the first scheme that starts a hierarchical URL or precedes a query or fragment. */
function redactWord(word: string): string {
  const suffix = Math.max(word.lastIndexOf("?"), word.lastIndexOf("#"));
  for (
    let from = 0, colon = word.indexOf(":");
    colon >= 0;
    from = colon + 1, colon = word.indexOf(":", from)
  ) {
    if (suffix < colon && !(word.startsWith("//", colon + 1) && word.length > colon + 3)) continue;
    let start = colon;
    for (let i = colon - 1; i >= from && /[a-z\d+.-]/i.test(word.charAt(i)); i--)
      if (/[a-z]/i.test(word.charAt(i))) start = i;
    if (start < colon) return word.slice(0, start) + redactUrl(word.slice(start));
  }
  return word;
}

/** Preserve safe cause identity; copy unsafe causes without mutating caller errors. */
export function redactCause(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (typeof value === "string") return redactText(value);
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  let changed = false;
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) continue;
    if ("value" in descriptor) {
      const original = descriptor.value;
      descriptor.value =
        key === "url" && typeof original === "string"
          ? redactUrl(original)
          : redactCause(original, seen);
      changed ||= descriptor.value !== original;
    }
    Object.defineProperty(copy, key, descriptor);
  }
  return changed ? copy : value;
}
