// AUTHORED-BY GPT-6.3 Astra
import { locales, validateCatalog } from "@jeswr/suite-i18n";
import { expect, it } from "vitest";
import { messages as setup } from "../src/shell/onboarding/messages";
import { messages as registration } from "../src/shell/registration/messages";
import { privacyText } from "../src/shell/registration/privacy-text";
import { directory } from "../src/welcome/directory";
import { guide } from "../src/welcome/guide";
import { messages as welcome } from "../src/welcome/messages";

for (const [name, { english, catalogs }] of Object.entries({
  registration,
  setup,
  welcome,
  directory,
  guide,
  privacyText,
})) {
  it(`translates all ${name} messages with the same placeholders`, () => {
    expect(Object.keys(catalogs).sort()).toEqual(locales.filter((key) => key !== "en").sort());
    for (const [language, translations] of Object.entries(catalogs)) {
      expect(Object.keys(translations).sort(), language).toEqual(Object.keys(english).sort());
      expect(validateCatalog(english, translations), language).toEqual([]);
      expect(
        Object.values(translations).every(
          (message) => typeof message === "string" && message.trim().length > 0,
        ),
      ).toBe(true);
    }
  });
}
