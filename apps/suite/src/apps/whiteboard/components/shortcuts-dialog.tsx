// AUTHORED-BY Claude Opus 5.6
"use client";
import { Dialog, DialogContent, DialogDescription, DialogTitle, Kbd } from "@jeswr/suite-ui";
import { TOOLS } from "./tools";

const GROUPS: readonly { title: string; rows: readonly (readonly [string, string])[] }[] = [
  {
    title: "Tools",
    rows: [
      ...TOOLS.map(({ label, key }) => [label, key] as const),
      ["Keep the tool after drawing", "Q"],
      ["Add the shape without a pointer", "Enter"],
    ],
  },
  {
    title: "Shapes",
    rows: [
      ["Write in the shape or edit text", "Enter"],
      ["Add the next shape, joined by an arrow", "Ctrl arrows"],
      ["Start the next sticky note", "Tab"],
      ["Select more than one", "Shift click"],
      ["Everything a shape can do", "Right click"],
      ["Move by a little, or by 10", "Arrows, Shift arrows"],
      ["Copy by dragging", "Alt drag"],
      ["Keep proportions or straight lines", "Shift drag"],
      ["Drag without lining up or attaching", "Ctrl drag"],
      ["Group, ungroup", "Ctrl G, Ctrl Shift G"],
      ["Bring to front, send to back", "Ctrl Shift ], Ctrl Shift ["],
      ["Copy style, paste style", "Ctrl Alt C, Ctrl Alt V"],
      ["Lock or unlock", "Ctrl Shift L"],
      ["Duplicate", "Ctrl D"],
      ["Delete", "Delete"],
    ],
  },
  {
    title: "Board",
    rows: [
      ["Undo, redo", "Ctrl Z, Ctrl Shift Z"],
      ["Cut, copy, paste", "Ctrl X, Ctrl C, Ctrl V"],
      ["Select all", "Ctrl A"],
      ["Find on this board", "Ctrl F"],
      ["Zoom in, zoom out", "+, −"],
      ["Actual size", "0"],
      ["Fit the drawing", "Shift 1"],
      ["Zoom to what is selected", "Shift 2"],
      ["Move around", "Space drag, or scroll"],
      ["Finish typing", "Esc"],
    ],
  },
];
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="wb-shortcuts">
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>On a Mac, use Cmd in place of Ctrl.</DialogDescription>
        <div className="wb-shortcut-groups">
          {GROUPS.map(({ title, rows }) => (
            <section key={title}>
              <h2>{title}</h2>
              <dl>
                {rows.map(([label, keys]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      {keys.split(", ").map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
