// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import {
  PRESENCE_HUES,
  PresenceAvatars,
  type PresencePerson,
  presenceColour,
  presenceHue,
  presenceInitials,
  tokens,
} from "../src/index.js";

const people: PresencePerson[] = [
  { id: "https://ada.example/profile#me", name: "Ada Lovelace", activity: "editing" },
  { id: "https://grace.example/profile#me", name: "Grace Hopper", activity: "viewing" },
  { id: "https://alan.example/profile#me", name: "Alan Turing" },
  { id: "https://edsger.example/profile#me", name: "Edsger Dijkstra", activity: "viewing" },
  { id: "https://barbara.example/profile#me", name: "Barbara Liskov", activity: "editing" },
];

async function expectAccessible(container: HTMLElement) {
  // jsdom has no layout engine; the token contrast gate and browser axe cover contrast.
  const result = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  expect(result.violations).toEqual([]);
}

describe("presence colours", () => {
  it("uses the 15 original app hues, each backed by a --presence token at L 0.60 C 0.14", () => {
    expect(PRESENCE_HUES).toHaveLength(15);
    for (const hue of PRESENCE_HUES) {
      const token = tokens.find((t) => t.name === `--presence-${hue}`);
      expect(token?.light).toMatch(/^oklch\(0\.60 0\.14 \d+\)$/);
    }
  });

  it("hashes a WebID to a stable hue", () => {
    const id = "https://ada.example/profile#me";
    expect(presenceHue(id)).toBe(presenceHue(id));
    expect(presenceColour(id)).toBe(`var(--presence-${presenceHue(id)})`);
    expect(PRESENCE_HUES).toContain(presenceHue(""));
    // Pinned values: changing the hash would recolour every collaborator.
    expect(presenceHue("https://ada.example/profile#me")).toBe("calendar");
    expect(presenceHue("https://grace.example/profile#me")).toBe("permissions");
  });

  it("spreads many WebIDs across every hue", () => {
    const seen = new Set(
      Array.from({ length: 300 }, (_, i) => presenceHue(`https://p${i}.example/#me`)),
    );
    expect(seen.size).toBe(PRESENCE_HUES.length);
  });
});

describe("presenceInitials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["  grace   brewster  hopper ", "GH"],
    ["Cher", "C"],
    ["", "?"],
    ["élodie ünal", "ÉÜ"],
    ["😀 Smile", "😀S"],
  ])("%j → %s", (name, initials) => {
    expect(presenceInitials(name)).toBe(initials);
  });
});

describe("PresenceAvatars", () => {
  it("renders nothing when nobody is here", () => {
    const { container } = render(<PresenceAvatars people={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("lists everyone with their activity when within max", async () => {
    const { container } = render(
      <main>
        <PresenceAvatars people={people.slice(0, 3)} />
      </main>,
    );
    const list = screen.getByRole("list", { name: "3 people here" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "ALAda Lovelace, editing",
      "GHGrace Hopper, viewing",
      "ATAlan Turing",
    ]);
    expect(items[0]?.getAttribute("title")).toBe("Ada Lovelace, editing");
    expect(items[0]?.dataset.activity).toBe("editing");
    expect(items[0]?.style.getPropertyValue("--suite-presence-colour")).toBe(
      presenceColour(people[0]?.id ?? ""),
    );
    // The initials are visual only; the accessible text is the full name.
    expect(items[0]?.querySelector('[aria-hidden="true"]')?.textContent).toBe("AL");
    await expectAccessible(container);
  });

  it("collapses the rest into +N, keeping every name for screen readers", async () => {
    const { container } = render(
      <main>
        <PresenceAvatars people={people} max={3} />
      </main>,
    );
    const items = within(screen.getByRole("list", { name: "5 people here" })).getAllByRole(
      "listitem",
    );
    expect(items).toHaveLength(3);
    const overflow = items[2];
    expect(overflow?.querySelector('[aria-hidden="true"]')?.textContent).toBe("+3");
    expect(overflow?.textContent).toContain(
      "and 3 more: Alan Turing, Edsger Dijkstra, and Barbara Liskov",
    );
    expect(overflow?.getAttribute("title")).toBe(
      "Alan Turing, Edsger Dijkstra, and Barbara Liskov",
    );
    await expectAccessible(container);
  });

  it("shows the last person instead of +1 when exactly max people are here", () => {
    render(<PresenceAvatars people={people.slice(0, 4)} max={4} />);
    expect(screen.queryByText(/^\+/)).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("deduplicates a person present in several tabs, preferring editing", () => {
    const ada = people[0] as PresencePerson;
    render(
      <PresenceAvatars
        people={[
          { ...ada, activity: "viewing" },
          people[1] as PresencePerson,
          { ...ada, activity: "editing" },
        ]}
      />,
    );
    expect(screen.getByRole("list", { name: "2 people here" })).toBeTruthy();
    expect(screen.getByText("Ada Lovelace, editing")).toBeTruthy();
  });

  it("uses a singular group label and accepts translated labels", () => {
    const { rerender } = render(<PresenceAvatars people={people.slice(0, 1)} />);
    expect(screen.getByRole("list", { name: "1 person here" })).toBeTruthy();
    rerender(
      <PresenceAvatars
        people={people}
        max={2}
        size="sm"
        labels={{
          group: (n) => `${n} personas aquí`,
          activity: (a) => (a === "editing" ? "editando" : "viendo"),
          overflow: (n, names) => `y ${n} más: ${names.join(", ")}`,
        }}
      />,
    );
    const list = screen.getByRole("list", { name: "5 personas aquí" });
    expect(list.dataset.size).toBe("sm");
    expect(screen.getByText("Ada Lovelace, editando")).toBeTruthy();
    expect(screen.getByText(/^y 4 más: Grace Hopper/)).toBeTruthy();
  });

  it("rejects a max below one", () => {
    expect(() => render(<PresenceAvatars people={people} max={0} />)).toThrow(RangeError);
  });

  it("styles colours only through presence tokens", () => {
    const css = readFileSync("src/styles/components.css", "utf8");
    const block = css.slice(css.indexOf(".suite-presence {"), css.indexOf('[data-slot="badge"]'));
    expect(block).toContain("var(--suite-presence-colour");
    expect(block).not.toMatch(/#[\da-f]{3,8}\b|oklch\(/i);
  });
});

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
it("changes language in place, honors partial overrides and isolates RTL names", () => {
  const view = render(
    <I18nProvider locale="es">
      <PresenceAvatars people={people} max={3} />
    </I18nProvider>,
  );
  expect(screen.getByRole("list", { name: "5 personas aquí" })).toBeTruthy();
  expect(screen.getByText("Ada Lovelace, editando")).toBeTruthy();
  expect(screen.getByText("Grace Hopper, viendo")).toBeTruthy();
  expect(screen.getByText("y 3 más: Alan Turing, Edsger Dijkstra y Barbara Liskov")).toBeTruthy();
  view.rerender(
    <I18nProvider locale="ar">
      <PresenceAvatars people={people} max={3} labels={{ group: () => "فريق" }} />
    </I18nProvider>,
  );
  const items = within(screen.getByRole("list", { name: "فريق" })).getAllByRole("listitem");
  expect(items[0]?.title).toBe("\u2068Ada Lovelace\u2069، \u2068يعدّل\u2069");
  expect(items[2]?.textContent).toContain("آخرون");
  expect(items[2]?.textContent).toContain("Barbara Liskov");
});
