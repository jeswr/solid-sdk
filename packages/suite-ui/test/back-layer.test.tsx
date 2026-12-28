// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  BackLayerProvider,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  type OpenBackLayer,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "../src/index.js";

let layers: { close: () => void; always: boolean; page: boolean }[] = [];
const host: OpenBackLayer = (close, options) => {
  const layer = { close, ...options };
  layers.push(layer);
  return () => {
    layers = layers.filter((other) => other !== layer);
  };
};
const back = () => act(() => layers.at(-1)?.close());
const show = (ui: ReactNode) => render(<BackLayerProvider value={host}>{ui}</BackLayerProvider>);

beforeEach(() => {
  layers = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  [
    "a dialog",
    true,
    () => (
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>Layer</DialogTitle>
          <DialogDescription>Text</DialogDescription>
        </DialogContent>
      </Dialog>
    ),
  ],
  [
    "a sheet",
    true,
    () => (
      <Sheet>
        <SheetTrigger>Open</SheetTrigger>
        <SheetContent>
          <SheetTitle>Layer</SheetTitle>
          <SheetDescription>Text</SheetDescription>
        </SheetContent>
      </Sheet>
    ),
  ],
  [
    "a question",
    false,
    () => (
      <AlertDialog>
        <AlertDialogTrigger>Open</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Layer</AlertDialogTitle>
          <AlertDialogDescription>Text</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    ),
  ],
  [
    "a popover",
    false,
    () => (
      <Popover>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Layer</PopoverContent>
      </Popover>
    ),
  ],
])("Back closes %s", (_name, page, ui) => {
  show(ui());
  expect(layers).toEqual([]);
  fireEvent.click(screen.getByText("Open"));
  expect(screen.getByText("Layer")).toBeTruthy();
  expect(layers).toMatchObject([{ always: false, page }]);
  back();
  expect(screen.queryByText("Layer")).toBeNull();
  expect(layers).toEqual([]);
});

it("Back closes a menu, and the dialog that one of its items opened", () => {
  function Item() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setOpen(true)}>Rename</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogTitle>New name</DialogTitle>
            <DialogDescription>Text</DialogDescription>
          </DialogContent>
        </Dialog>
      </>
    );
  }
  show(<Item />);
  const press = () => fireEvent.keyDown(screen.getByText("Actions"), { key: "Enter" });
  press();
  back();
  expect(screen.queryByText("Rename")).toBeNull();
  press();
  fireEvent.click(screen.getByText("Rename"));
  expect(screen.getByText("New name")).toBeTruthy();
  expect(layers).toHaveLength(1);
  back();
  expect(screen.queryByText("New name")).toBeNull();
  expect(layers).toEqual([]);
});

it("Back closes a context menu", () => {
  const onOpenChange = vi.fn();
  show(
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger>Photo</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Delete</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByText("Photo"));
  expect(screen.getByText("Delete")).toBeTruthy();
  back();
  expect(screen.queryByText("Delete")).toBeNull();
  expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  expect(layers).toEqual([]);
});

const form = (props: Parameters<typeof Dialog>[0]) => (
  <Dialog {...props}>
    <DialogContent>
      <DialogTitle>Form</DialogTitle>
      <DialogDescription>Text</DialogDescription>
    </DialogContent>
  </Dialog>
);

it("a dialog may refuse, and one that nobody can close is no layer", () => {
  const refuse = vi.fn();
  const view = show(form({ open: true, onOpenChange: refuse }));
  back();
  expect(refuse).toHaveBeenCalledWith(false);
  expect(screen.getByText("Form")).toBeTruthy();
  expect(layers).toHaveLength(1);
  view.unmount();
  expect(layers).toEqual([]);
  show(form({ open: true }));
  expect(layers).toEqual([]);
});

it("a dialog can be a layer on every screen, or on none, and needs no host", () => {
  show(form({ defaultOpen: true, backLayer: true }));
  expect(layers).toMatchObject([{ always: true }]);
  cleanup();
  show(form({ defaultOpen: true, backLayer: false }));
  expect(layers).toEqual([]);
  cleanup();
  render(form({ defaultOpen: true }));
  expect(screen.getByText("Form")).toBeTruthy();
});
