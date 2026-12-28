// AUTHORED-BY Claude Opus 5.6

/** A shape's link, when it is one that is safe to open. */
export function linkOf(e: { [field: string]: unknown }): string | null {
  if (typeof e.link !== "string" || e.link.length > 4000) return null;
  try {
    const url = new URL(e.link);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
/** What a person typed as a link: a site's name needs no https in front. Null when it is not one. */
export function typedLink(value: string): string | null {
  const words = value.trim();
  if (!words || /\s/.test(words)) return null;
  const whole = linkOf({ link: words });
  if (whole) return whole;
  return /^[^:/]+\.[^:/]{2,}/.test(words) ? linkOf({ link: `https://${words}` }) : null;
}
