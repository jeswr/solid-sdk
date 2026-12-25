// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** Things in an order that the person gives them: by dragging, from a menu, or with the keyboard. */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  useDirection,
} from "@jeswr/suite-ui";
import { GripVertical, MoreHorizontal } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useReorder } from "@/lib/reorder";

export interface Arranged {
  id: string;
  title: string;
  children: ReactNode;
  /** What else can be done with it, after the moves. */
  actions?: ReactNode;
}
export function Arrange({
  label,
  items,
  disabled,
  fixed = false,
  move,
  direction = "down",
  className = "media-arrange",
}: {
  label: string;
  items: readonly Arranged[];
  disabled: boolean;
  /** Shown in order, without the means to change it. */
  fixed?: boolean;
  /** `false` when it stays where it is. */
  move: (from: number, to: number) => unknown;
  direction?: "down" | "across";
  className?: string;
}) {
  const list = useRef<HTMLOListElement>(null);
  const right = useDirection() === "rtl" ? -1 : 1;
  const [said, setSaid] = useState("");
  const focus = useRef<{ index: number; on: "handle" | "menu" }>(undefined);
  /** A menu that moved its row leaves the focus to where the row went. */
  const moving = useRef(false);
  const place = (from: number, to: number, on?: "handle" | "menu") => {
    const item = items[from];
    if (disabled || !item || from === to || to < 0 || to >= items.length) return;
    if (move(from, to) === false) return;
    if (on) focus.current = { index: to, on };
    setSaid(`Moved ${item.title} to position ${to + 1} of ${items.length}`);
  };
  const { landing, start } = useReorder(list, (from, to) => place(from, to, "handle"), direction);
  useLayoutEffect(() => {
    const wanted = focus.current;
    if (!wanted) return;
    const target = list.current?.querySelector<HTMLElement>(
      `[data-row="${wanted.index}"] [data-arrange="${wanted.on}"]`,
    );
    focus.current = undefined;
    target?.focus({ preventScroll: true });
    target?.closest("[data-row]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
  const last = items.length - 1;
  return (
    <>
      <ol ref={list} className={className} aria-label={label} data-direction={direction}>
        {items.map(({ id, title, children, actions }, index) => (
          <li
            key={id}
            data-row={index}
            data-over={landing?.index === index ? landing.side : undefined}
          >
            {items.length > 1 && !fixed && (
              <IconButton
                className="media-handle"
                variant="ghost"
                size="icon-sm"
                data-arrange="handle"
                label={`Move ${title}, position ${index + 1} of ${items.length}`}
                disabled={disabled}
                onPointerDown={(event) => start(event, index)}
                onKeyDown={(event) => {
                  const step = { ArrowUp: -1, ArrowLeft: -right, ArrowDown: 1, ArrowRight: right }[
                    event.key
                  ];
                  const to =
                    event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? last
                        : step === undefined
                          ? undefined
                          : index + step;
                  if (to === undefined) return;
                  event.preventDefault();
                  place(index, to, "handle");
                }}
              >
                <GripVertical size={18} aria-hidden="true" />
              </IconButton>
            )}
            {children}
            {(actions || items.length > 1) && !fixed && (
              <DropdownMenu
                onOpenChange={(open) => {
                  if (open) moving.current = false;
                }}
              >
                <DropdownMenuTrigger asChild>
                  <IconButton
                    className="media-arrange-menu"
                    variant="ghost"
                    data-arrange="menu"
                    label={`More actions for ${title}`}
                    disabled={disabled}
                  >
                    <MoreHorizontal size={18} aria-hidden="true" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onCloseAutoFocus={(event) => {
                    if (moving.current) event.preventDefault();
                  }}
                >
                  {items.length > 1 &&
                    (
                      [
                        ["Move to top", 0],
                        ["Move up", index - 1],
                        ["Move down", index + 1],
                        ["Move to bottom", last],
                      ] as const
                    ).map(([name, to]) => (
                      <DropdownMenuItem
                        key={name}
                        disabled={to < 0 || to > last || to === index}
                        onSelect={() => {
                          moving.current = true;
                          place(index, to, "menu");
                        }}
                      >
                        {name}
                      </DropdownMenuItem>
                    ))}
                  {actions && items.length > 1 && <DropdownMenuSeparator />}
                  {actions}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ol>
      <p className="sr-only" role="status" data-media-moved>
        {said}
      </p>
    </>
  );
}
