// AUTHORED-BY GPT-6.3 Astra
import { assert, expect, it, vi } from "vitest";
import { act, click, h, key, mount } from "../drive-ui-dom";

const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } = await import(
  "@jeswr/suite-ui"
);
const { FileSubmenu } = await import("../../src/apps/slides/components/file-submenu");

async function openMenu() {
  const choose = vi.fn();
  await mount(
    h(
      DropdownMenu,
      { defaultOpen: true },
      h(DropdownMenuTrigger, null, "File"),
      h(
        DropdownMenuContent,
        null,
        h(
          FileSubmenu,
          { label: "Download" },
          h(DropdownMenuItem, { onSelect: choose }, "PowerPoint"),
        ),
      ),
    ),
  );
  const trigger = document.querySelector<HTMLElement>('[role="menuitem"][aria-haspopup]');
  assert.isNotNull(trigger);
  const submenu = () => {
    const menu = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
    assert.isNotNull(menu);
    return menu;
  };
  return { trigger, choose, submenu };
}

it("keeps a submenu open when the pointer moves straight into a command on the left", async () => {
  const { trigger, choose, submenu } = await openMenu();
  await click(trigger);
  const menu = submenu();
  const item = menu.querySelector<HTMLElement>('[role="menuitem"]');
  assert.isNotNull(item);
  menu.dataset.side = "left";
  await act(() => {
    const event = new MouseEvent("pointerout", {
      bubbles: true,
      relatedTarget: item,
      clientX: 70,
      clientY: 415,
    });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    trigger.dispatchEvent(event);
  });
  expect(item.isConnected).toBe(true);
  await click(item);
  expect(choose).toHaveBeenCalledOnce();
});

it("returns to the parent command with the left arrow", async () => {
  const { trigger, choose, submenu } = await openMenu();
  await key(trigger, "ArrowRight");
  await key(submenu(), "ArrowLeft");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
  expect(choose).not.toHaveBeenCalled();
});
