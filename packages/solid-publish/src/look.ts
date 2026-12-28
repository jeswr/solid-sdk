// AUTHORED-BY GPT-6.3 Astra
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { entities, type LookData } from "./generated/model.js";

export type { LookData };

/** Each pair is a foreground on the themes' light and dark backgrounds respectively. */
export const ACCENTS = {
  red: ["#b4232d", "#ff9c99"],
  orange: ["#aa400d", "#ffb681"],
  green: ["#166534", "#91d7a2"],
  teal: ["#00665e", "#73d9cc"],
  blue: ["#1d4ed8", "#97c3ff"],
  purple: ["#6b31ab", "#cfacff"],
  pink: ["#a81b60", "#ffa5cc"],
  grey: ["#485362", "#c4cdd9"],
} as const satisfies Record<NonNullable<LookData["accent"]>, readonly [string, string]>;

export interface FooterLink {
  label: string;
  href: string;
}

/** Only the three kinds of address defined by SiteLook. No credentials, hidden controls or extra mail headers. */
export function footerAddress(href: string): boolean {
  if (/[\s\p{Cc}\p{Cf}<>"\\]|%0[ad]/iu.test(href)) return false;
  if (/^tel:\+?\d[\d().-]*$/i.test(href)) return true;
  if (/^mailto:/i.test(href)) {
    const separator = href.indexOf("?");
    const address = separator < 0 ? href : href.slice(0, separator);
    return (
      /^mailto:[^@/:?#%,;]+@[^@/:?#%,;.]+(?:\.[^@/:?#%,;.]+)+$/i.test(address) &&
      (separator < 0 ||
        /^(?:subject|body)=[^&#]*(?:&(?:subject|body)=[^&#]*)*$/i.test(href.slice(separator + 1)))
    );
  }
  if (!/^https:\/\/[^/]/i.test(href)) return false;
  try {
    const url = new URL(href);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}
function checked(label: string, href: string): FooterLink {
  if (!label.trim() || /[\p{Cc}\p{Cf}]/u.test(label) || !footerAddress(href))
    throw new TypeError("Give each link a name and a web, email or telephone address.");
  return { label, href };
}
/** One plain Markdown link per line. Labels are text, never Markdown to render as HTML. */
export function footerLinks(value: string | undefined): FooterLink[] {
  if (!value) return [];
  return value.split(/\r?\n/).map((line) => {
    const match = /^\[((?:[^[\]\\]|\\[[\]\\])*)\]\((.+)\)$/.exec(line);
    if (!match) throw new TypeError("Each footer link must have a name and an address.");
    return checked((match[1] as string).replace(/\\(.)/g, "$1"), match[2] as string);
  });
}
export function footerText(links: readonly FooterLink[]): string | undefined {
  if (!links.length) return undefined;
  return links
    .map((link) => {
      const { label, href } = checked(link.label.trim(), link.href.trim());
      return `[${label.replace(/[\\[\]]/g, "\\$&")}](${href})`;
    })
    .join("\n");
}

export function validateLook(data: LookData): LookData {
  const url = "https://validation.invalid/look";
  const valid = entities.Look.parse(url, entities.Look.build(url, data));
  if (
    !valid ||
    valid.accent !== data.accent ||
    valid.picture !== data.picture ||
    valid.footerLinks !== data.footerLinks
  )
    throw new TypeError("Choose a colour and a picture this site can use.");
  footerLinks(valid.footerLinks);
  return valid;
}
export function serializeLook(url: string, data: LookData): Promise<string> {
  return entities.Look.serialize(url, validateLook(data));
}
export function parseLook(url: string, dataset: DatasetCore): LookData | undefined {
  const data = entities.Look.parse(url, dataset);
  // Refuse to shorten a newer document by dropping fields this release cannot represent.
  if (!data || entities.Look.build(url, data).size !== dataset.size) return undefined;
  try {
    return validateLook(data);
  } catch {
    return undefined;
  }
}
