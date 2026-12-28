// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { HomeHeader, HomePod } from "../src/apps/home/components/home-header";

it.each([
  ["en-GB", "Friday 25 December"],
  ["en-US", "Friday, December 25"],
])("keeps the date format for %s when the display language is English", (dateLocale, expected) => {
  const html = renderToStaticMarkup(
    <I18nProvider locale="en" dateLocale={dateLocale}>
      <HomeHeader displayName="Alice" now={new Date(2026, 11, 25, 12).getTime()} />
    </I18nProvider>,
  );
  expect(html).toContain(expected);
});

it.each([
  ["09", "Alice Wilder", "Buenos días, Alice"],
  ["13", "Alice Wilder", "Buenas tardes, Alice"],
  ["20", "Alice Wilder", "Buenas noches, Alice"],
  ["02", "", "Buenas noches"],
  ["09", "", "Buenos días"],
  ["13", "", "Buenas tardes"],
])("translates the Home headings at %s for %s", (hour, displayName, expected) => {
  const html = renderToStaticMarkup(
    <I18nProvider locale="es">
      <HomeHeader displayName={displayName} now={Date.parse(`2026-11-01T${hour}:00:00Z`)} />
      <HomePod
        now={Date.parse(`2026-11-01T${hour}:00:00Z`)}
        items={[]}
        storageUrl="https://alice.example/"
        used={1024}
        status="ready"
        onRetry={() => {}}
      />
    </I18nProvider>,
  );
  expect(html).toContain(expected);
  expect(html).toContain("domingo, 1 de noviembre");
  expect(html).toContain("Tu pod");
});
