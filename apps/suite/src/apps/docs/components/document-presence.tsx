// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { PresenceAvatars, presenceColour } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { yCursorPlugin } from "@tiptap/y-tiptap";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Awareness, livePerson, presenceNews } from "@/lib/live/presence";
import type { PodSession } from "@/lib/session/pod-session";
import { setCursors } from "../editor/cursors";
import { liveCursor } from "../lib/editor/live-cursor";

/** How long a name stands beside a cursor that has moved. */
const NAME_FOR_MS = 2_500;
/** Somebody who reloads the page has not left. */
const NEWS_AFTER_MS = 2_000;

function peers(awareness: Awareness) {
  return Array.from(awareness.getStates()).flatMap(([id, state]) => {
    const who = id === awareness.clientID ? undefined : livePerson(state?.user);
    return who ? [who] : [];
  });
}

/** The cursors of other people, each with a name that shows for a moment when it moves. */
function remoteCursors(awareness: Awareness) {
  const labels = new Map<
    number,
    { element: HTMLElement; name: string; timer?: ReturnType<typeof setTimeout> }
  >();
  const places = new Map<number, string>();
  const show = (id: number) => {
    const label = labels.get(id);
    if (!label) return;
    const { element } = label;
    const tag = element.firstElementChild;
    if (tag && !tag.textContent) tag.textContent = label.name;
    element.dataset.moved = "";
    clearTimeout(label.timer);
    label.timer = setTimeout(() => {
      delete element.dataset.moved;
      // After the 200 ms fade, a name must no longer be searchable or
      // selectable as part of the page. Keep the caret itself in place.
      label.timer = setTimeout(() => {
        if (tag) tag.textContent = "";
      }, 200);
    }, NAME_FOR_MS);
    requestAnimationFrame(() => {
      const page = element.closest(".ProseMirror")?.getBoundingClientRect();
      const name = element.firstElementChild?.getBoundingClientRect();
      const { left, top } = element.getBoundingClientRect();
      if (!page || !name) return;
      // The name stays on the page: to the left of a cursor near its edge, below on the first line.
      element.toggleAttribute("data-left", left + name.width > Math.min(page.right, innerWidth));
      element.toggleAttribute("data-below", top - name.height < page.top);
    });
  };
  const moved = () => {
    for (const [id, state] of awareness.getStates()) {
      const place = JSON.stringify(liveCursor(state?.cursor) ?? null);
      if (id === awareness.clientID || places.get(id) === place) continue;
      places.set(id, place);
      show(id);
    }
    for (const id of places.keys())
      if (!awareness.getStates().has(id)) {
        places.delete(id);
        clearTimeout(labels.get(id)?.timer);
        labels.delete(id);
      }
  };
  awareness.on("change", moved);
  const plugin = yCursorPlugin(awareness, {
    awarenessStateFilter: (_, id, state) =>
      id !== awareness.clientID && !!livePerson(state?.user) && !!liveCursor(state?.cursor),
    cursorBuilder: (user, id) => {
      const element = document.createElement("span");
      const label = document.createElement("span");
      const who = livePerson(user);
      element.className = "docs-remote-cursor";
      // Who is here is said once, beside the title; a moving name in the text would be read out.
      element.setAttribute("aria-hidden", "true");
      if (who) element.style.setProperty("--docs-person", presenceColour(who.id));
      element.append(label);
      clearTimeout(labels.get(id)?.timer);
      labels.set(id, { element, name: who?.name ?? "" });
      show(id);
      return element;
    },
    selectionBuilder: (user) => ({
      class: "docs-remote-selection",
      style: `background-color:color-mix(in oklch, ${presenceColour(livePerson(user)?.id ?? "")} 25%, transparent)`,
    }),
  });
  return {
    plugin,
    stop: () => {
      awareness.off("change", moved);
      for (const { timer } of labels.values()) clearTimeout(timer);
    },
  };
}

/** Said once for each person who comes or leaves, and never for where they are. */
function PresenceNews({ people }: { people: ReturnType<typeof peers> }) {
  const [news, setNews] = useState("");
  const said = useRef<ReadonlyMap<string, string>>(new Map());
  const now = useMemo(() => new Map(people.map(({ id, name }) => [id, name])), [people]);
  const key = [...now.keys()].sort().join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: only who is here, not each change
  useEffect(() => {
    const timer = setTimeout(() => {
      const words = presenceNews(said.current, now);
      said.current = now;
      if (words) setNews(words);
    }, NEWS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return (
    <span className="sr-only docs-presence-news" aria-live="polite">
      {news}
    </span>
  );
}

/** Who else has the document open: their faces here, and their cursors in the text. */
export function DocumentPresence({
  awareness,
  editor,
  session,
}: {
  awareness: Awareness | undefined;
  editor: Editor | null;
  session: Pick<PodSession, "webId" | "displayName">;
}) {
  const [people, setPeople] = useState<ReturnType<typeof peers>>([]);
  const { webId, displayName } = session;
  useEffect(() => {
    if (!awareness) return;
    // Every movement comes past here, and only another person is worth drawing the page for.
    const update = () =>
      setPeople((shown) => {
        const now = peers(awareness);
        return JSON.stringify(now) === JSON.stringify(shown) ? shown : now;
      });
    awareness.on("change", update);
    update();
    awareness.setLocalState({
      user: {
        webId,
        name: displayName || webId,
        // The cursor plugin expects legacy hex values. Derive the CSS token locally.
        presenceColor: presenceColour(webId),
      },
    });
    const cursors = editor && !editor.isDestroyed ? remoteCursors(awareness) : undefined;
    if (cursors && editor) setCursors(editor, cursors.plugin);
    return () => {
      awareness.off("change", update);
      cursors?.stop();
      if (cursors && editor && !editor.isDestroyed) setCursors(editor, null);
      awareness.setLocalState(null);
      setPeople([]);
    };
  }, [editor, awareness, webId, displayName]);
  return (
    <>
      <PresenceAvatars size="sm" people={people} />
      <PresenceNews people={people} />
    </>
  );
}
