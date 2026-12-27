// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type ComponentType, lazy, useEffect } from "react";
import { toastFailure } from "@/lib/load-failure";

/** Keep the list usable when a new editor chunk isn't available on this device. */
export function lazyEditor<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  Unavailable: ComponentType<{ title: string }>,
) {
  return lazy<ComponentType<Props>>(async () => {
    try {
      return { default: await load() };
    } catch (cause) {
      const title = "We couldn't open the editor.";
      return {
        default: function MissingEditor() {
          useEffect(() => toastFailure(cause, title), []);
          return <Unavailable title={title} />;
        },
      };
    }
  });
}
