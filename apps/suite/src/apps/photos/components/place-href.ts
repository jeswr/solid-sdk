// AUTHORED-BY Claude Opus 5.6
export function placeHref(key: string) {
  return `/photos/places?place=${encodeURIComponent(key)}`;
}
