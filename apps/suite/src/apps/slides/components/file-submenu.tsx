// AUTHORED-BY GPT-6.3 Astra
"use client";

import { DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@jeswr/suite-ui";
import type { ReactNode } from "react";

export function FileSubmenu({
  label,
  disabled = false,
  children,
}: {
  label: string;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        disabled={disabled}
        onPointerLeave={(event) => {
          // A submenu can open to the left on a phone. If the pointer is already inside
          // it, don't let a previous rightward motion send focus back to the parent.
          const id = event.currentTarget.getAttribute("aria-controls");
          if (
            id &&
            event.relatedTarget instanceof Node &&
            document.getElementById(id)?.contains(event.relatedTarget)
          )
            event.preventDefault();
        }}
      >
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="sld-file-submenu">{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
