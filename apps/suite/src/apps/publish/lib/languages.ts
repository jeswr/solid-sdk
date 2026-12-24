// AUTHORED-BY Claude Opus 5.6
/** The languages a site can say it is written in, by name. Any other keeps the code it has. */
const CODES =
  "ar bn bg ca cs cy da de el en-GB en-US es et eu fa fi fr ga gd gl he hi hr hu id is it ja ko lt lv ms mt nb nl pl pt-BR pt-PT ro ru sk sl sq sr sv sw ta th tr uk ur vi zh-Hans zh-Hant".split(
    " ",
  );
/** By name in the reader's own language, with the ones this site or person already uses. */
export function languages(
  used: readonly string[],
  locale?: string,
): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(locale, { type: "language" });
  return [...new Set([...CODES, ...used])]
    .map((code) => ({ code, name: nameOf(names, code) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}
function nameOf(names: Intl.DisplayNames, code: string): string {
  try {
    return names.of(code) as string;
  } catch {
    // Settings made before there was a list hold whatever was typed.
    return code;
  }
}
/** The language this person uses their device in. */
export function ownLanguage(preferred = globalThis.navigator?.language): string {
  try {
    const [code = ""] = Intl.getCanonicalLocales(preferred);
    return /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(code) ? code : "en-GB";
  } catch {
    return "en-GB";
  }
}
