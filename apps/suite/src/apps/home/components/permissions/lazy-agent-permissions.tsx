// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ComponentType, useEffect, useState } from "react";

/**
 * Home's block about the personal agent. It shows nothing to anyone without one, and checking
 * brings a lot of code, so Home opens first. What could not be loaded is asked for again once
 * the device is back online, or the person comes back to the page.
 */
export function LazyAgentPermissions() {
  const [Permissions, setPermissions] = useState<ComponentType>();
  useEffect(() => {
    if (Permissions) return;
    let live = true;
    const load = () =>
      import("./home-agent-permissions")
        .then(({ HomeAgentPermissions }) => {
          if (live) setPermissions(() => HomeAgentPermissions);
        })
        .catch(() => {
          /* Asked for again below; the Permissions page has the same block. */
        });
    void load();
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [Permissions]);
  return Permissions ? <Permissions /> : null;
}
