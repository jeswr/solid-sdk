// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { PresenceAvatars, presenceColour } from "@jeswr/suite-ui";
import type { YSolidProvider } from "@jeswr/y-solid/provider";
import type { Editor } from "@tiptap/react";
import { yCursorPlugin, yCursorPluginKey } from "@tiptap/y-tiptap";
import { useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";

type Awareness = YSolidProvider["awareness"];
function person(user: unknown) {
  if (!user || typeof user !== "object" || !("webId" in user) || !("name" in user)) return;
  const { webId, name } = user;
  if (
    typeof webId !== "string" ||
    webId.length > 2048 ||
    !/^https?:\/\//.test(webId) ||
    typeof name !== "string" ||
    !name.trim()
  )
    return;
  return { id: webId, name: name.trim().slice(0, 80), activity: "editing" as const };
}
function validPosition(position: unknown) {
  if (!position || typeof position !== "object") return false;
  const { item, type, tname, assoc } = position as Record<string, unknown>;
  const id = (value: unknown) =>
    value === null ||
    value === undefined ||
    (typeof value === "object" &&
      "client" in value &&
      "clock" in value &&
      typeof value.client === "number" &&
      typeof value.clock === "number" &&
      Number.isSafeInteger(value.client) &&
      Number.isSafeInteger(value.clock) &&
      value.client >= 0 &&
      value.clock >= 0);
  return (
    !!(item || type || tname) &&
    id(item) &&
    id(type) &&
    (tname == null || tname === "prosemirror") &&
    (assoc === undefined || Number.isSafeInteger(assoc))
  );
}
function peers(awareness: Awareness) {
  return Array.from(awareness.getStates()).flatMap(([id, state]) =>
    id === awareness.clientID ? [] : (person(state?.user) ?? []),
  );
}

export function DocumentPresence({
  awareness,
  editor,
  session,
}: {
  awareness: Awareness;
  editor: Editor | null;
  session: Pick<PodSession, "webId" | "displayName">;
}) {
  const [, render] = useState(0);
  useEffect(() => {
    const update = () => render((v) => v + 1);
    awareness.on("change", update);
    awareness.setLocalState({
      user: {
        webId: session.webId,
        name: session.displayName || session.webId,
        // The cursor plugin expects legacy hex values. Derive the CSS token locally.
        presenceColor: presenceColour(session.webId),
      },
    });
    if (editor && !editor.isDestroyed)
      editor.registerPlugin(
        yCursorPlugin(awareness, {
          awarenessStateFilter: (_, id, state) => {
            const cursor = state?.cursor as { anchor?: unknown; head?: unknown } | undefined;
            return (
              id !== awareness.clientID &&
              !!person(state?.user) &&
              validPosition(cursor?.anchor) &&
              validPosition(cursor?.head)
            );
          },
          cursorBuilder: (user) => {
            const cursor = document.createElement("span");
            const label = document.createElement("span");
            const who = person(user);
            cursor.className = "docs-remote-cursor";
            if (who) {
              cursor.style.borderColor = label.style.backgroundColor = presenceColour(who.id);
              label.textContent = who.name;
            }
            cursor.append(label);
            return cursor;
          },
          selectionBuilder: (user) => ({
            style: `background-color:color-mix(in oklch, ${presenceColour(person(user)?.id ?? "")} 25%, transparent)`,
          }),
        }),
      );
    return () => {
      awareness.off("change", update);
      if (editor && !editor.isDestroyed) editor.unregisterPlugin(yCursorPluginKey);
      awareness.setLocalState(null);
    };
  }, [editor, awareness, session]);
  return <PresenceAvatars size="sm" people={peers(awareness)} />;
}
