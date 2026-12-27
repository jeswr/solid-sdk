// AUTHORED-BY GPT-6.3 Astra
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { expect, it, vi } from "vitest";
import manifest from "../public/media/manifest.json";
import { FeatureClips } from "../src/welcome/videos";
import { act, mount } from "./drive-ui-dom";

it("translates the built-in clips, labels the captions honestly and preserves the chosen clip", async () => {
  vi.stubGlobal("location", window.location);
  vi.stubGlobal("history", window.history);
  const clips = manifest.clips;
  const list = (locale: string) => (
    <I18nProvider locale={locale}>
      <FeatureClips clips={clips} />
    </I18nProvider>
  );
  const { host, render } = await mount(list("fr"));
  expect(host.querySelector("label")?.textContent).toBe("Choisir une fonction");
  expect(host.querySelector("h3")?.textContent).toBe("Prendre une note");
  expect(host.querySelector("track")?.getAttribute("srclang")).toBe("en");
  expect(host.querySelector("track")?.getAttribute("label")).toBe("Anglais");
  const scroll = vi.fn();
  Object.defineProperty(host.querySelector("#clips"), "scrollIntoView", { value: scroll });
  const picker = host.querySelector("select") as HTMLSelectElement;
  await act(() => {
    picker.value = "search";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(scroll).toHaveBeenCalledWith({ block: "start" });
  await render(list("es"));
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(picker.value).toBe("search");
  expect(host.querySelector("h3")?.textContent).toBe("Encontrar un archivo");
  expect(host.querySelector("p")?.textContent).not.toContain("Search helps");
});
