// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it, vi } from "vitest";
import { act, deferred, h } from "./drive-ui-dom";
import { eventually, fill, healthUi } from "./health-ui-harness";

vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/health",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const { DiarySheet } = await import("../src/apps/health/components/diary-sheet");
const { RecordSheet } = await import("../src/apps/health/components/record-sheet");
const { WorkoutSheet } = await import("../src/apps/health/components/workout-sheet");
const { toast } = await import("@jeswr/suite-ui");

it.each([
  ["medicine", "#hlt-record-name", "Iron", "record"],
  ["meal", "#hlt-diary-foods", "Sandwich", "diary entry"],
  ["workout", "#hlt-workout-minutes", "34", "workout"],
])("protects the %s draft during a slow save and brings the failure into view", async (kind, selector, text, noun) => {
  const held = deferred<void>();
  const reached = vi.fn();
  const onClose = vi.fn();
  const scroll = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    const { show } = await healthUi("https://save.health.test/", (inner) => async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith(".ttl")) {
        reached();
        await held.promise;
        return new Response(null, { status: 503 });
      }
      return inner(input, init);
    });
    await show(
      kind === "medicine"
        ? h(RecordSheet, { kind: "medications", onClose })
        : kind === "meal"
          ? h(DiarySheet, { kind: "meal", onClose })
          : h(WorkoutSheet, { onClose }),
    );
    const field = document.querySelector<HTMLInputElement>(selector);
    if (!field?.form) throw new Error(`Missing field ${selector}`);
    const form = field.form;
    await fill(field, text);
    vi.mocked(toast.error).mockClear();
    scroll.mockClear();
    await act(async () =>
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await eventually(() => expect(reached).toHaveBeenCalled());
    expect(field.matches(":disabled")).toBe(true);
    await act(async () => held.resolve());
    await eventually(() =>
      expect(field.form?.textContent).toContain(
        `Couldn't save ${kind === "meal" ? "your" : "this"} ${noun}`,
      ),
    );
    expect(field.matches(":disabled")).toBe(false);
    expect(field.value).toBe(text);
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    await fill(field, `${text}5`);
    expect(field.value).toBe(`${text}5`);
  } finally {
    await act(async () => held.resolve());
    HTMLElement.prototype.scrollIntoView = original;
  }
});
