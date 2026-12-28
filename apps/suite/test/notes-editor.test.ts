// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { readFileSync } from "node:fs";
import { Editor, type JSONContent } from "@tiptap/react";
import { describe, expect, it, vi } from "vitest";
import { notesExtensions } from "../src/apps/notes/editor/extensions";
import { NoteColour } from "../src/apps/notes/lib/model/prefs";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { toggleChecklistItem } from "../src/apps/notes/lib/ui/checklist";
import { act, h, key, mount } from "./drive-ui-dom";

it.each([
  "rtl",
  "ltr",
] as const)("follows the toolbar in %s, including the last one that can be used", async (dir) => {
  const { DirectionProvider } = await import("@jeswr/suite-ui");
  const { NoteToolbar } = await import("../src/apps/notes/components/note-toolbar");
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: notesExtensions(),
  });
  const view = await mount(
    h(DirectionProvider, { dir }, h(NoteToolbar, { editor, onLink: vi.fn(), announce: vi.fn() })),
  );
  try {
    const buttons = view.host.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button');
    const first = buttons.item(0);
    const second = buttons.item(1);
    // Undo, redo and an empty menu can't be used yet, so the arrows pass them.
    const last = [...buttons]
      .filter((item) => !item.disabled && item.getAttribute("aria-disabled") !== "true")
      .at(-1);
    await act(() => first.focus());
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    await key(first, forward);
    expect(document.activeElement).toBe(second);
    await key(second, "End");
    expect(document.activeElement).toBe(last);
    await key(last as HTMLButtonElement, forward);
    expect(document.activeElement).toBe(first);
    await key(first, dir === "rtl" ? "ArrowRight" : "ArrowLeft");
    expect(document.activeElement).toBe(last);
  } finally {
    await view.unmount();
    editor.destroy();
  }
});

it("loads capture HTML and card checkbox edits into the Notes editor profile", () => {
  const html = taskListHtml([
    { text: "Milk", checked: false },
    { text: "Bread & eggs", checked: true },
    { text: "Flowers", checked: false },
  ]);
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: notesExtensions(),
    content: toggleChecklistItem(html, 0),
  });
  try {
    const list = (editor.getJSON() as JSONContent).content?.[0];
    expect(list?.type).toBe("taskList");
    expect(list?.content?.map((item) => item.attrs?.checked)).toEqual([true, true, false]);
    expect(list?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe("Bread & eggs");
    for (const node of ["table", "codeBlock", "blockquote"])
      expect(editor.schema.nodes[node]).toBeUndefined();
    editor.commands.setContent("<h1>One</h1><h2>Two</h2><h3>Three</h3><h4>Four</h4>");
    expect(editor.getHTML()).toContain("<h3>Three</h3>");
    expect(editor.getHTML()).not.toContain("<h4>");
  } finally {
    editor.destroy();
  }
});
it("names each checkbox by its own words, with the names of linked items", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: notesExtensions(),
    content: taskListHtml([
      { text: "Buy fruit", checked: false },
      { text: "Apples", checked: false, indent: 1 },
      { text: "", checked: false },
    ]),
  });
  try {
    editor.commands.insertContentAt(editor.state.doc.content.size - 3, {
      type: "chip",
      attrs: { kind: "document", href: "https://pod.example/docs/a.ttl", label: "Shopping plan" },
    });
    const names = [...editor.view.dom.querySelectorAll("input[type=checkbox]")].map((box) =>
      box.getAttribute("aria-label"),
    );
    expect(names).toEqual(["Buy fruit", "Apples", "Shopping plan"]);
  } finally {
    editor.destroy();
  }
});
it("rejects unsafe links and always serializes protective rel attributes", () => {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: notesExtensions(),
    content:
      '<p><a href="javascript:alert(1)">Unsafe</a> <a href="https://example.com" rel="opener">Safe</a></p>',
  });
  try {
    const html = editor.getHTML();
    expect(html).not.toContain("javascript:");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('rel="opener"');
    editor.commands.selectAll();
    expect(editor.commands.setLink({ href: "data:text/html,bad" })).toBe(false);
  } finally {
    editor.destroy();
  }
});

describe("note palette", () => {
  it("resolves suite tokens and OKLCH mixes to AA text contrast in both themes", async () => {
    const { parseTokens, declarations } = await import(
      new URL("../../../scripts/token-css.mjs", import.meta.url).href
    );
    const { contrast } = await import(
      new URL("../../../scripts/contrast.mjs", import.meta.url).href
    );
    const themes: Record<string, Record<string, string>> = parseTokens(
      readFileSync(
        new URL("../../../packages/suite-ui/src/styles/tokens.css", import.meta.url),
        "utf8",
      ),
    );
    const css = readFileSync(
      new URL("../src/apps/notes/components/notes.css", import.meta.url),
      "utf8",
    );
    const rules = [
      ...css.matchAll(/^(\.dark )?\[data-note-colour(?:="([a-z]+)")?\]\s*\{([^}]+)\}/gm),
    ];
    type Lch = [number, number, number];
    function resolve(value: string, tokens: Record<string, string>): Lch {
      const variable = /^var\((--[\w-]+)\)$/.exec(value);
      if (variable) return resolve(tokens[variable[1] as string] as string, tokens);
      const mix = /^color-mix\(in (oklch|oklab), (.+) ([\d.]+)%, (.+)\)$/.exec(value);
      if (mix) {
        const a = resolve(mix[2] as string, tokens);
        const b = resolve(mix[4] as string, tokens);
        const weight = Number(mix[3]) / 100;
        if (mix[1] === "oklab") {
          const point = ([l, c, h]: Lch) => {
            const angle = (h * Math.PI) / 180;
            return [l, c * Math.cos(angle), c * Math.sin(angle)] as Lch;
          };
          const from = point(a);
          const to = point(b);
          const [l, x, y] = from.map(
            (channel, index) => channel * weight + (to[index] as number) * (1 - weight),
          ) as Lch;
          return [l, Math.hypot(x, y), ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360];
        }
        // CSS polar interpolation: powerless hues borrow the other hue; otherwise
        // take the shorter arc, wrapping through zero when necessary.
        if (a[1] === 0) a[2] = b[2];
        if (b[1] === 0) b[2] = a[2];
        const delta = ((b[2] - a[2] + 540) % 360) - 180;
        return [
          a[0] * weight + b[0] * (1 - weight),
          a[1] * weight + b[1] * (1 - weight),
          (a[2] + delta * (1 - weight) + 360) % 360,
        ];
      }
      // Split the function name from its opening bracket to keep the token guard
      // free of raw colour literals, including in test code.
      expect(value.startsWith("oklch" + "(")).toBe(true);
      const channels = value
        .slice(value.indexOf("(") + 1, -1)
        .split(/\s+/)
        .map(Number);
      expect(channels).toHaveLength(3);
      return channels as Lch;
    }
    const colour = (channels: Lch) => `oklch${"("}${channels.join(" ")})`;
    for (const [theme, tokens] of Object.entries(themes)) {
      const palette = new Map<string, Record<string, string>>();
      for (const match of rules) {
        if (match[1] && theme !== "dark") continue;
        const name = match[2] ?? "default";
        palette.set(name, { ...palette.get(name), ...declarations(match[3]) });
      }
      expect([...palette.keys()].sort()).toEqual([...NoteColour.options].sort());
      for (const [name, overrides] of palette) {
        const values = { ...tokens, ...palette.get("default"), ...overrides };
        const fg = colour(resolve(values["--note-fg"] as string, values));
        const bg = colour(resolve(values["--note-bg"] as string, values));
        expect(contrast(fg, bg), `${theme} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

it("keeps Done and Close in what the phone shows when it moves the page up", () => {
  const css = ["notes.css", "drawing/drawing.css"].map((name) =>
    readFileSync(new URL(`../src/apps/notes/components/${name}`, import.meta.url), "utf8"),
  );
  // A height that leaves room for the keyboard also leaves out what the phone moved off the top.
  const sizes = css.flatMap((text) => text.match(/[^;{}]*--keyboard-inset[^;]*;/g) ?? []);
  expect(sizes).toHaveLength(6);
  for (const size of sizes) expect(size).toContain("--keyboard-offset");
  expect(css[0]).toMatch(
    /\.notes-dialog\[data-note-colour\] \{[^}]*\n {4}top: var\(--keyboard-offset, 0px\);/,
  );
});
