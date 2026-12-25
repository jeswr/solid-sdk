// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import { rectangle } from "@jeswr/excalidraw-scene";
import { afterEach, expect, it, vi } from "vitest";
import "./drive-ui-dom";
import { type PanelActions, StylePanel } from "../src/apps/whiteboard/components/style-panel";
import { ToolBar } from "../src/apps/whiteboard/components/tool-bar";
import { DEFAULT_DRAW_STYLE, stylesFor } from "../src/apps/whiteboard/state/style";

const { cleanup, fireEvent, render, screen, within } = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
)(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

afterEach(() => {
  cleanup();
  vi.stubGlobal("matchMedia", window.matchMedia);
});

const controls = () => ({
  tool: "select" as const,
  keep: false,
  canComment: true,
  mayDraw: true,
  onTool: vi.fn(),
  onKeep: vi.fn(),
  onShape: vi.fn(),
  sticker: "⭐",
  onSticker: vi.fn(),
  onImage: vi.fn(),
});

it("groups shapes on a narrow screen and lets the arrow keys follow the two rows", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const props = controls();
  const { rerender } = render(<ToolBar {...props} />);
  const bar = within(screen.getByRole("toolbar"));
  const buttons = bar.getAllByRole("button");
  expect(buttons).toHaveLength(14);
  expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([buttons[0]]);
  const first = bar.getByRole("button", { name: "Select (V)" });
  fireEvent.keyDown(first, { key: "ArrowDown" });
  const box = bar.getByRole("button", { name: "Rectangle (R)" });
  expect(document.activeElement).toBe(box);
  fireEvent.keyDown(box, { key: "ArrowRight" });
  const more = bar.getByRole("button", { name: "More shapes (G)" });
  expect(document.activeElement).toBe(more);
  expect(buttons.filter((button) => button.tabIndex === 0)).toEqual([more]);
  fireEvent.click(more);
  const shapes = within(await screen.findByRole("dialog", { name: "Shapes" }));
  for (const name of ["Ellipse (O)", "Diamond (D)", "Line (L)", "Section (F)", "Triangle"])
    expect(shapes.getByRole("button", { name })).toBeTruthy();
  fireEvent.click(shapes.getByRole("button", { name: "Line (L)" }));
  expect(props.onTool).toHaveBeenCalledWith("line", true);
  rerender(<ToolBar {...props} tool="line" />);
  expect(more.getAttribute("aria-pressed")).toBe("true");
});

it("keeps every tool one key away from its neighbours and leaves read-only tools in one row", () => {
  const props = controls();
  const { rerender } = render(<ToolBar {...props} />);
  const bar = within(screen.getByRole("toolbar"));
  const first = bar.getByRole("button", { name: "Select (V)" });
  const last = bar.getByRole("button", { name: "Keep tool selected (Q)" });
  expect(bar.getByRole("button", { name: "Ellipse (O)" })).toBeTruthy();
  fireEvent.keyDown(first, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(last);
  fireEvent.keyDown(last, { key: "Home" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "End" });
  expect(document.activeElement).toBe(last);
  rerender(<ToolBar {...props} mayDraw={false} tool="hand" />);
  const hand = bar.getByRole("button", { name: "Hand (H)" });
  expect(bar.getAllByRole("button")).toHaveLength(2);
  expect(hand.tabIndex).toBe(0);
  fireEvent.keyDown(hand, { key: "ArrowRight" });
  expect(document.activeElement).toBe(bar.getByRole("button", { name: "Comment (C)" }));
});

it("separates drawing styles from arranging a selection and keeps editing on the same tab", () => {
  const actions = { resize: vi.fn(), link: vi.fn() } as unknown as PanelActions;
  const selected = rectangle(0, 0, 120, 80);
  const view = (width: number) => (
    <StylePanel
      style={DEFAULT_DRAW_STYLE}
      kind="rectangle"
      keys={new Set(stylesFor("rectangle"))}
      selected={[{ ...selected, width }]}
      canConnect
      onStyle={vi.fn()}
      actions={actions}
    />
  );
  const { rerender } = render(view(120));
  expect(screen.getByRole("tab", { name: "Style" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("group", { name: "Fill colour" })).toBeTruthy();
  const arrange = screen.getByRole("tab", { name: "Arrange" });
  fireEvent.mouseDown(arrange, { button: 0 });
  expect(screen.queryByRole("group", { name: "Fill colour" })).toBeNull();
  const field = screen.getByLabelText("Shape width");
  fireEvent.change(field, { target: { value: "180" } });
  expect(actions.resize).toHaveBeenCalledWith(180, 80);
  rerender(view(180));
  expect(arrange.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByLabelText("Shape width")).toBe(field);
  const link = screen.getByLabelText("Link");
  fireEvent.change(link, { target: { value: "example.org" } });
  fireEvent.blur(link);
  expect(actions.link).toHaveBeenCalledWith("https://example.org/");
});
