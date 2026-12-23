// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// Set up the DOM before Radix chooses its browser layout effects.
import "./drive-ui-dom";

import type { HealthFact } from "@jeswr/pkg-health";
import { beforeEach, expect, it, vi } from "vitest";
import { KnowledgeDetail } from "../src/apps/health/components/knowledge-detail";
import { formatDay } from "../src/lib/dates";
import { act, click, h, mount } from "./drive-ui-dom";
import { condition } from "./knowledge-fact-fixtures";

const ctx = vi.hoisted(() => ({
  forget: vi.fn(async () => false),
  correct: vi.fn(async () => false),
  facts: [] as HealthFact[],
}));
vi.mock("../src/apps/health/state/knowledge-context", () => ({
  useKnowledge: () => ({
    data: { source: "demo", owner: "o", view: { facts: ctx.facts } },
    busy: false,
    forget: ctx.forget,
    correct: ctx.correct,
  }),
}));
beforeEach(() => {
  vi.stubGlobal("matchMedia", window.matchMedia.bind(window));
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  ctx.forget.mockClear();
  ctx.correct.mockClear();
});
const noop = () => {};
function dialog(selector = '[role="dialog"]') {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}
function control(root: ParentNode, text: string) {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === text,
  );
  if (!found) throw new Error(`Missing control: ${text}`);
  return found;
}
async function fill(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function open(fact: HealthFact) {
  ctx.facts = [fact];
  await mount(h(KnowledgeDetail, { fact, onClose: noop, onSelect: noop }));
}
async function submit() {
  await act(async () => {
    dialog()
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("K7: a refused Forget keeps the dialog open and says so", async () => {
  await open(condition(1));
  await click(control(dialog(), "Forget"));
  await click(control(dialog('[role="alertdialog"]'), "Forget fact"));
  expect(ctx.forget).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(dialog('[role="alertdialog"]').textContent).toContain("This fact changed");
});

it("K7: a refused correction keeps the form open and says so", async () => {
  await open(condition(1));
  await click(control(dialog(), "Correct"));
  await fill("hlt-correction-name", "Fictional renamed condition");
  await submit();
  expect(ctx.correct).toHaveBeenCalledTimes(1);
  expect(dialog().querySelector("form")).not.toBeNull();
  expect(dialog().querySelector('form [role="alert"]')?.textContent).toContain("This fact changed");
});

it("K3: renaming a fact with a recorded dateTime keeps that literal and saves", async () => {
  ctx.correct.mockResolvedValueOnce(true as never);
  await open(condition(1, { period: { start: "2025-03-03T10:00:00Z", end: "2025-04" } }));
  await click(control(dialog(), "Correct"));
  await fill("hlt-correction-name", "Fictional renamed condition");
  await submit();
  expect(ctx.correct).toHaveBeenCalledTimes(1);
  const replacement = (ctx.correct.mock.calls[0] as unknown as [HealthFact, unknown])[1] as {
    value: Record<string, unknown>;
  };
  expect(replacement.value.validFrom).toEqual({
    value: "2025-03-03T10:00:00Z",
    datatype: "dateTime",
  });
  expect(replacement.value.validThrough).toEqual({ value: "2025-04", datatype: "gYearMonth" });
  expect(dialog().querySelector("form")).toBeNull();
});

it("K3: correction is disabled, with a reason, when a date cannot be kept", async () => {
  await open(condition(1, { period: { start: "2025-03-03+01:00" } }));
  expect(control(dialog(), "Correct").disabled).toBe(true);
  expect(dialog().textContent).toContain("would lose data");
});

it("K3: a medication with a non-numeric dose is not rewritten", async () => {
  await open(
    condition(1, {
      kind: "medication",
      label: "Fictional medicine",
      product: { name: "Fictional medicine" },
      dose: { value: "1-2", unit: "tablet" },
    } as never),
  );
  expect(control(dialog(), "Correct").disabled).toBe(true);
  expect(dialog().textContent).toContain("would lose data");
});

it("K3: correcting a coded condition keeps its concept node and its exactMatch link", async () => {
  ctx.correct.mockResolvedValueOnce(true as never);
  const concept = "https://example.org/fictional/codes/local";
  const exactMatch = "http://snomed.info/id/195967001";
  await open(condition(1, { code: { iri: exactMatch, concept, exactMatch, value: "EX" } }));
  await click(control(dialog(), "Correct"));
  await fill("hlt-correction-name", "Fictional renamed condition");
  await submit();
  const replacement = (ctx.correct.mock.calls[0] as unknown as [HealthFact, unknown])[1] as {
    value: Record<string, unknown>;
  };
  expect(replacement.value.code).toEqual({ id: concept, value: "EX", exactMatch });
});

// A fact with no recorded product node (a blank node in the file) gets one of its own.
it.each([
  ["reuses its recorded product node", "https://example.org/fictional/meds#product"],
  ["with no recorded product node mints one from its subject", undefined],
] as const)("K12: correcting a medication %s", async (_title, iri) => {
  ctx.correct.mockResolvedValueOnce(true as never);
  await open(
    condition(1, {
      kind: "medication",
      label: "Fictional medicine",
      subject: "https://example.org/fictional/meds#a",
      product: { ...(iri ? { iri } : {}), name: "Fictional medicine" },
    } as never),
  );
  await click(control(dialog(), "Correct"));
  await fill("hlt-correction-name", "Fictional renamed medicine");
  await submit();
  const replacement = (ctx.correct.mock.calls[0] as unknown as [HealthFact, unknown])[1] as {
    value: { medication: { id: string } };
  };
  expect(replacement.value.medication.id).toBe(
    iri ?? "https://example.org/fictional/meds#a-product",
  );
});

it("K5: the sheet does not print epoch milliseconds or internal fields", async () => {
  await open(
    condition(1, {
      period: { start: "2025-03-03", startTime: 1740960000000 },
      affectedBySkipped: true,
    }),
  );
  const text = dialog().textContent ?? "";
  expect(text).not.toContain("1740960000000");
  expect(text).not.toMatch(/Start Time|Effective Time Ms|Affected By Skipped|Corroboration/);
  expect(text).toContain(formatDay("2025-03-03"));
});

it("K2: the sheet states that a later update could not be read", async () => {
  await open(condition(1, { affectedBySkipped: true }));
  expect(dialog().textContent).toContain("A later update to this could not be read");
});

it("K-E: a note whose property repeats a fixed label renders both rows without a key clash", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  await open(
    condition(9, { kind: "note", property: "kind", value: "Fictional note value" } as never),
  );
  const labels = [...dialog().querySelectorAll("dt")].map((dt) => dt.textContent);
  expect(labels.filter((label) => label === "Kind")).toHaveLength(2);
  expect(dialog().textContent).toContain("Fictional note value");
  expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
  errors.mockRestore();
});

it("K14: hostile strings from a file render as text and an unsafe source URL gives no link", async () => {
  const markup = '<img src=x onerror="globalThis.hostile=1">';
  const base = condition(10, { label: markup });
  await open({
    ...base,
    provenance: {
      ...base.provenance,
      sources: [
        {
          iri: "https://example.org/fictional/source#1",
          title: markup,
          url: "javascript:globalThis.hostile=1",
        },
      ],
    },
  } as HealthFact);
  expect(dialog().querySelector("img")).toBeNull();
  expect(dialog().textContent).toContain(markup);
  expect(
    [...dialog().querySelectorAll("a")].some((a) =>
      a.getAttribute("href")?.startsWith("javascript"),
    ),
  ).toBe(false);
  expect(dialog().textContent).not.toContain("Open source");
});

it("K8: a graph-supplied source link opens in a new tab and names its host, not the file's label", async () => {
  const base = condition(11);
  await open({
    ...base,
    provenance: {
      ...base.provenance,
      sources: [
        {
          iri: "https://example.org/fictional/source#2",
          title: "Your bank: sign in here",
          url: "https://fictional-elsewhere.example/journal",
        },
      ],
    },
  } as HealthFact);
  const links = [...dialog().querySelectorAll("a")];
  expect(links).toHaveLength(1);
  const link = links[0] as HTMLAnchorElement;
  expect(link.getAttribute("href")).toBe("https://fictional-elsewhere.example/journal");
  expect(link.target).toBe("_blank");
  expect(link.rel).toBe("noopener noreferrer");
  expect(link.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(link.textContent).toBe("Open source on fictional-elsewhere.example (opens in a new tab)");
  expect(link.textContent).not.toContain("Your bank");
  const described = document.getElementById(link.getAttribute("aria-describedby") ?? "");
  expect(described?.tagName).toBe("H5");
  expect(described?.textContent).toBe("Your bank: sign in here");
});

it("K8: links to several sources on one host get distinct names and are described by their titles", async () => {
  const base = condition(12);
  await open({
    ...base,
    provenance: {
      ...base.provenance,
      sources: [
        {
          iri: "https://example.org/fictional/source#3",
          title: "Morning journal",
          url: "https://fictional-elsewhere.example/a",
        },
        {
          iri: "https://example.org/fictional/source#4",
          title: "Evening journal",
          url: "https://fictional-elsewhere.example/b",
        },
      ],
    },
  } as HealthFact);
  const links = [...dialog().querySelectorAll("a")];
  expect(links.map((link) => link.textContent)).toEqual([
    "Open source 1 of 2 on fictional-elsewhere.example (opens in a new tab)",
    "Open source 2 of 2 on fictional-elsewhere.example (opens in a new tab)",
  ]);
  expect(
    links.map(
      (link) => document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent,
    ),
  ).toEqual(["Morning journal", "Evening journal"]);
});
