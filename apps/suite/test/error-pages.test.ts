// AUTHORED-BY Claude Opus 5.6
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({ usePathname: () => "/docs/d/SECRET" }));

import ErrorPage from "../src/app/error";
import GlobalError from "../src/app/global-error";

const button = (host: Element, name: string) =>
  [...host.querySelectorAll("button, a")].find((item) => item.textContent === name) as HTMLElement;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

it("offers feedback first, copies safe details, and says that GitHub needs an account", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const reset = vi.fn();
  const error = new TypeError("https://pod.example/private");
  const { host } = await mount(h(ErrorPage, { error, reset }));
  expect(host.textContent).toContain("What you had already saved is still there");
  expect(button(host, "Go to Home").getAttribute("href")).toBe("/home");
  expect(button(host, "Give feedback").getAttribute("href")).toBe("/feedback");
  expect(
    button(host, "Report on GitHub (opens GitHub, needs an account)").getAttribute("href"),
  ).toContain("https://github.com/");
  await act(async () => button(host, "Copy details").click());
  expect(writeText.mock.calls[0]?.[0]).toContain("Route: /docs/d/[ref]");
  expect(writeText.mock.calls[0]?.[0]).toContain("Error type: TypeError");
  expect(writeText.mock.calls[0]?.[0]).not.toMatch(/SECRET|private/);
  expect(host.querySelector("[role=status]")?.textContent).toContain("Details copied");
  writeText.mockRejectedValueOnce(new Error("denied"));
  await act(async () => button(host, "Copy details").click());
  expect(host.querySelector("[role=status]")?.textContent).toContain("couldn't be copied");
  await act(() => button(host, "Reload").click());
  expect(reset).toHaveBeenCalledOnce();
});

it("reassures, leads Home and follows the device's or the chosen theme when everything failed", async () => {
  const html = renderToStaticMarkup(h(GlobalError));
  expect(html).toContain("color-scheme:light dark");
  expect(html).toContain("What you had already saved is still there.");
  expect(html).toContain('href="/home"');
  localStorage.setItem("theme", "dark");
  await mount(h(GlobalError));
  const schemes = [...document.querySelectorAll("html")].map((page) => page.style.colorScheme);
  expect(schemes).toContain("dark");
});
