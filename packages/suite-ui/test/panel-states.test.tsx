// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { expect, it, vi } from "vitest";
import { DirectionProvider } from "../src/index.js";
import { panels } from "./panel-fixtures.js";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
async function accessible() {
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    result.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => [v.id, v.nodes.map((n) => n.html)]),
  ).toEqual([]);
}
it.each(Object.entries(panels))(
  "%s supports all states with accessible feedback",
  async (_name, panel) => {
    const title = "A real item";
    const view = render(panel.render({}));
    expect(screen.getByText(panel.empty)).toBeTruthy();
    await accessible();
    view.rerender(panel.render({ state: { status: "loading" } }, title));
    expect(screen.getByRole("status", { name: "Loading…" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText(title)).toBeNull();
    await accessible();
    const onRetry = vi.fn();
    view.rerender(
      panel.render({ state: { status: "error", category: "unreachable", onRetry } }, title),
    );
    expect(screen.getByRole("alert").textContent).toContain("Can't reach your storage");
    expect(screen.queryByText(title)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    await accessible();
    view.rerender(panel.render({ readOnly: true }, title));
    expect(screen.getByText("Read only")).toBeTruthy();
    expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", {
        name: /^(Sign out|Add another account|Dismiss |Approve|Resolve|Restore|Add person|Clear search)/,
      }),
    ).toBeNull();
    await accessible();
    view.rerender(panel.render({}, title));
    expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.queryByText("Read only")).toBeNull();
    await accessible();
  },
  15000,
);

it.each([
  "en",
  "ar",
] as const)("exposes the %s ShareDialog reflow prompt on picker focus", async (locale) => {
  const dir = locale === "ar" ? "rtl" : "ltr";
  render(
    <I18nProvider locale={locale}>
      <DirectionProvider dir={dir}>
        {panels.ShareDialog?.render({}, (locale === "ar" ? "مستند" : "Report").repeat(50))}
      </DirectionProvider>
    </I18nProvider>,
  );
  const dialog = screen.getByRole("dialog");
  const chipButton = dialog.querySelector(".su-person-chip button");
  expect(chipButton).toBeTruthy();
  expect(document.activeElement).toBe(chipButton);
  const picker = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
  const list = screen.getByRole("listbox", { hidden: true });
  const prompt = within(list).getByRole("option", { hidden: true });
  expect(picker?.getAttribute("aria-controls")).toBe(list.id);
  expect(list.hidden).toBe(true);
  expect(prompt.classList.contains("su-muted")).toBe(true);
  expect(screen.queryByRole("listbox")).toBeNull();

  act(() => picker?.focus());
  expect(picker?.getAttribute("aria-expanded")).toBe("true");
  expect(list.hidden).toBe(false);
  expect(within(screen.getByRole("listbox")).getByRole("option")).toBe(prompt);
  expect(prompt.getAttribute("aria-disabled")).toBe("true");
  await accessible();
});

it.each(
  Object.entries(panels),
)("%s translates retry and read-only feedback in RTL", (_name, panel) => {
  const rtl = (node: React.ReactNode) => (
    <I18nProvider locale="ar">
      <DirectionProvider dir="rtl">{node}</DirectionProvider>
    </I18nProvider>
  );
  const view = render(
    rtl(panel.render({ state: { status: "error", category: "offline", onRetry: vi.fn() } })),
  );
  expect(screen.getByRole("button", { name: "إعادة المحاولة" })).toBeTruthy();
  const longText = "دليل".repeat(80);
  view.rerender(rtl(panel.render({ readOnly: true }, longText)));
  expect(screen.getAllByText(longText).length).toBeGreaterThan(0);
  expect(screen.getByText("للقراءة فقط")).toBeTruthy();
});
