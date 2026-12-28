// AUTHORED-BY Claude Opus 5.6
import { type PhoneRegion, SUPPORTED_PHONE_REGIONS } from "../phone";
import { callingPlans } from "../phone/plans";

/** The time zones a country keeps, where the browser knows them. */
function timeZones(country: string): readonly string[] | undefined {
  const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & {
    getTimeZones?(): string[] | undefined;
  };
  return locale.getTimeZones?.();
}
/**
 * The country to read local numbers in, when the phone library has its numbering plan. With the
 * device's `timeZone`, only when that country keeps it: US English is the language of many
 * browsers outside the US, and a local number there would be saved as a US one. Then the person is
 * asked for the country code instead.
 */
export function phoneRegion(country: string, timeZone?: string): PhoneRegion | undefined {
  const region = SUPPORTED_PHONE_REGIONS.find((region) => region === country);
  // Some browsers say UTC everywhere, for privacy.
  if (!region || !timeZone || timeZone === "UTC") return region;
  return (timeZones(region)?.includes(timeZone) ?? true) ? region : undefined;
}
/** That country's calling code, such as "44": what a leading 0 stands for when searching. */
export function homeCallingCode(country: string, timeZone?: string): string | undefined {
  const region = phoneRegion(country, timeZone);
  return region && callingPlans[region].callingCode;
}
