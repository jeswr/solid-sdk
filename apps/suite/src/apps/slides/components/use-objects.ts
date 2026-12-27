// AUTHORED-BY Claude Opus 5.6
"use client";
/** What is chosen on the slide, and everything that can be done to it. */
import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  DECK_BYTE_LIMIT,
  type Deck,
  decodeDeck,
  newDeck,
  type Slide,
  type SlideObject,
} from "@jeswr/solid-slides";
import { useCallback, useEffect, useRef, useState } from "react";
import { isPlaced, slideHeight, slideRegions } from "../lib/design";
import {
  groupedObjects,
  groupMembers,
  groupNames,
  groupsOf,
  pastedObjects,
  ungroupedObjects,
  withoutLoneGroups,
} from "../lib/groups";
import {
  type Alignment,
  aligned,
  distributed,
  fitted,
  isLine,
  isTextBox,
  type Layer,
  layered,
  objectName,
  resizedGroup,
  turnedGroup,
  whole,
  withObjects,
} from "../lib/objects";

/**
 * The slide's own picture as an object: where its layout puts it, until someone moves it. Until its
 * size is known it takes all of the room there.
 */
export function layoutPicture(
  slide: Slide,
  deck: Pick<Deck, "aspectRatio">,
  size: { width: number; height: number } | undefined,
  text: boolean,
): SlideObject | undefined {
  if (slide.layout !== "image" || !slide.image || isPlaced(slide)) return undefined;
  const area = slideRegions(slide, deck.aspectRatio, { text }).media[0];
  if (!area) return undefined;
  const room = { width: area.w, height: area.h };
  const { width, height } = size ? fitted(size, room) : room;
  let id = "picture";
  while (slide.objects?.some((object) => object.id === id)) id += "-";
  return {
    id,
    ...whole({
      x: area.x + (area.w - width) / 2,
      y: area.y + (area.h - height) / 2,
      width,
      height,
    }),
    image: slide.image,
    ...(slide.imageAlt ? { alt: slide.imageAlt } : {}),
  };
}

/** How objects travel on the clipboard, between slides and presentations. */
export const OBJECTS_TYPE = "application/x-solid-slides-objects";
/** `from` is the presentation they are copied from, as its uploaded pictures belong to it. */
export function writeClipboard(data: DataTransfer, from: string, objects: readonly SlideObject[]) {
  const value = JSON.stringify({ from, objects });
  if (new TextEncoder().encode(value).length > DECK_BYTE_LIMIT) return false;
  data.setData(OBJECTS_TYPE, value);
  data.setData(
    "text/plain",
    objects
      .map(({ text, alt }) => text || alt || "")
      .filter(Boolean)
      .join("\n\n"),
  );
  return true;
}
/** Any page can put anything on the clipboard, so what comes back is checked like a file. */
export function readClipboard(
  data: DataTransfer,
): { from: string; objects: SlideObject[] } | undefined {
  const text = data.getData(OBJECTS_TYPE);
  if (
    !text ||
    text.length > DECK_BYTE_LIMIT ||
    new TextEncoder().encode(text).length > DECK_BYTE_LIMIT
  )
    return undefined;
  try {
    const copied = JSON.parse(text);
    if (
      typeof copied?.from !== "string" ||
      !Array.isArray(copied.objects) ||
      safeHttpIri(copied.from) !== copied.from
    )
      return undefined;
    const source = new URL(copied.from);
    if (source.username || source.password) return undefined;
    const deck = newDeck();
    const [slide] = deck.slides as [Slide];
    const { objects } = decodeDeck(
      JSON.stringify({ ...deck, slides: [{ ...slide, objects: copied.objects }] }),
    ).slides[0] as Slide;
    return objects && { from: copied.from, objects };
  } catch {
    return undefined;
  }
}

interface Choice {
  slide?: string;
  ids: string[];
  inside?: string;
  picking?: boolean;
  writing?: string;
  /** The letter that started the writing. */
  first?: string;
  draft?: SlideObject;
}
export type Change = Partial<SlideObject> | ((object: SlideObject) => Partial<SlideObject>);
export type ObjectEditing = ReturnType<typeof useObjects>;

export function useObjects({
  slide,
  deck,
  own,
  sized,
  onSize,
  editSlide,
  announce,
  focusStage,
}: {
  slide: Slide | undefined;
  deck: Deck;
  /** The slide's own picture, as `layoutPicture` places it. */
  own: SlideObject | undefined;
  /** Whether that picture's size is known; it can't be chosen before. */
  sized: boolean;
  onSize: (size: { width: number; height: number }) => void;
  editSlide: (id: string, change: (slide: Slide) => Slide, typing?: string) => void;
  announce: (text: string) => void;
  /** Puts the focus on an object, or on the slide itself. */
  focusStage: (object?: string) => void;
}) {
  const [state, setState] = useState<Choice>({ ids: [] });
  // A choice is for one slide, and for what is still on it after an undo.
  const here: Choice = state.slide === slide?.id ? state : { ids: [] };
  const placed = slide?.objects ?? [];
  // A new text box joins the slide with its first letter.
  const draft = placed.some(({ id }) => id === here.draft?.id) ? undefined : here.draft;
  const drawn: readonly SlideObject[] = [
    ...(own ? [own] : []),
    ...placed,
    ...(draft ? [draft] : []),
  ];
  const objects = sized ? drawn : drawn.filter((object) => object !== own);
  const names = groupNames(objects);
  const inside =
    here.inside !== undefined &&
    objects.some(({ id, group }) => group === here.inside && here.ids.includes(id) && names.has(id))
      ? here.inside
      : undefined;
  const selected = new Set(inside !== undefined ? here.ids : groupMembers(objects, here.ids));
  const chosen = objects.filter(({ id }) => selected.has(id));
  const chosenIds = chosen.map(({ id }) => id);
  const units = groupsOf(chosen);
  const writing = objects.find(({ id }) => id === here.writing);
  const height = slideHeight(deck.aspectRatio);

  const latest = useRef({ slide, own, draft, state, editSlide });
  latest.current = { slide, own, draft, state, editSlide };
  /** Edits the objects; changing the slide's own picture makes it one of them. */
  const edit = useCallback(
    (
      change: (objects: SlideObject[]) => readonly SlideObject[],
      { typing, touching = [] }: { typing?: string; touching?: readonly string[] } = {},
    ) => {
      const { slide, own, draft, editSlide } = latest.current;
      if (!slide) return;
      editSlide(
        slide.id,
        (now) => {
          const has = now.objects ?? [];
          const joins = (object: SlideObject | undefined) =>
            object && touching.includes(object.id) && !has.some(({ id }) => id === object.id)
              ? [object]
              : [];
          const all = [...(isPlaced(now) ? [] : joins(own)), ...has, ...joins(draft)];
          return withObjects({ ...now, objects: all }, change(all));
        },
        typing,
      );
    },
    [],
  );
  /** A text box nobody wrote in is not kept. */
  const tidy = useCallback(() => {
    const { slide: id, writing } = latest.current.state;
    if (id === undefined || writing === undefined) return;
    latest.current.editSlide(id, (slide) => {
      const left = slide.objects?.filter(
        (object) =>
          object.id !== writing || !isTextBox(object) || object.text?.trim() || object.fill,
      );
      return !left || left.length === slide.objects?.length
        ? slide
        : withObjects(slide, withoutLoneGroups(left));
    });
  }, []);
  const choose = useCallback(
    (ids: readonly string[], inside?: string, picking = false) => {
      tidy();
      setState((before) => {
        const slide = latest.current.slide?.id;
        const same =
          before.slide === slide &&
          before.writing === undefined &&
          before.inside === inside &&
          !!before.picking === picking &&
          before.ids.length === ids.length &&
          ids.every((id, at) => before.ids[at] === id);
        return same
          ? before
          : {
              ...(slide !== undefined ? { slide } : {}),
              ids: [...ids],
              ...(inside !== undefined ? { inside } : {}),
              picking,
            };
      });
    },
    [tidy],
  );
  const slideId = slide?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the slide is left.
  useEffect(() => tidy, [slideId, tidy]);

  const enter = (id: string) => {
    const member = objects.find((object) => object.id === id);
    if (!member || !names.has(id)) return;
    choose([id], member.group);
    focusStage(id);
    announce(`${names.get(id)}. Press Escape to leave the group.`);
  };
  const leave = () => {
    const id = chosenIds[0];
    if (id === undefined) return;
    choose([id]);
    focusStage(id);
    announce("Group selected");
  };
  const toggle = (id: string) => {
    const others = new Set(groupMembers(objects, [id]));
    const ids = selected.has(id) ? chosenIds.filter((id) => !others.has(id)) : [...chosenIds, id];
    choose(ids, undefined, !!here.picking && ids.length > 0);
    const count = groupMembers(objects, ids).length;
    announce(count === 1 ? "1 object selected" : `${count} objects selected`);
  };

  /** `first` is the letter that started it. */
  const write = (id: string, first?: string) =>
    setState({
      ...(slide ? { slide: slide.id } : {}),
      ids: [id],
      ...(names.has(id) ? { inside: objects.find((o) => o.id === id)?.group as string } : {}),
      writing: id,
      ...(first ? { first } : {}),
    });
  /** Starts a text box; one that nothing is written in is never added. */
  const start = (draft: SlideObject) =>
    setState({ ...(slide ? { slide: slide.id } : {}), ids: [draft.id], writing: draft.id, draft });
  const stopWriting = () => {
    if (!writing) return;
    const { id } = writing;
    const kept = !isTextBox(writing) || writing.text?.trim() || writing.fill;
    choose(kept ? [id] : [], kept ? inside : undefined);
    focusStage(kept ? id : undefined);
  };
  const change = (
    ids: readonly string[],
    to: Change | ReadonlyMap<string, Partial<SlideObject>>,
    options: { typing?: string; said?: string } = {},
  ) => {
    const changing = new Set(ids);
    edit(
      (all) =>
        all.map((object) => {
          if (!changing.has(object.id)) return object;
          const patch =
            to instanceof Map
              ? to.get(object.id)
              : typeof to === "function"
                ? to(object)
                : (to as Partial<SlideObject>);
          const next = { ...object, ...patch };
          // An entry set to undefined is one taken away.
          for (const key of Object.keys(next) as (keyof SlideObject)[])
            if (next[key] === undefined) delete next[key];
          return next;
        }),
      {
        touching: ids,
        ...(options.typing ? { typing: JSON.stringify([ids, options.typing]) } : {}),
      },
    );
    if (options.said) announce(options.said);
  };
  const add = (added: readonly SlideObject[]) => {
    const [first] = added;
    if (!first) return;
    edit((all) => [...all, ...added]);
    announce(
      added.length === 1
        ? `Added ${objectName(first).toLowerCase()}`
        : `Added ${added.length} objects`,
    );
    choose(added.map(({ id }) => id));
    focusStage(first.id);
  };
  const remove = (ids: readonly string[]) => {
    const { own, slide } = latest.current;
    if (!ids.length || !slide) return;
    const removed = new Set(ids);
    const remaining = (objects: readonly SlideObject[]) =>
      withoutLoneGroups(objects.filter(({ id }) => !removed.has(id)));
    // Taking away the slide's own picture before it was ever moved.
    if (own && removed.has(own.id))
      latest.current.editSlide(slide.id, (now) =>
        withObjects({ ...now, image: "", imageAlt: "" }, remaining(now.objects ?? [])),
      );
    else edit(remaining);
    announce(ids.length === 1 ? "Deleted" : `Deleted ${ids.length} objects`);
    choose([]);
    focusStage();
  };
  const paste = (pasted: readonly SlideObject[], duplicate = false) => {
    const copies = pastedObjects(pasted, objects, duplicate, height);
    add(copies);
    return copies;
  };
  return {
    /** Everything drawn, and those of them that can be chosen. */
    slideId,
    announce,
    drawn,
    objects,
    onSize,
    chosen,
    chosenIds,
    selected,
    names,
    units,
    inside,
    enter,
    leave,
    picking: !!here.picking,
    pickSeveral: () => {
      choose(chosenIds, undefined, !here.picking);
      focusStage(chosenIds[0]);
      announce(
        here.picking
          ? "Selection complete"
          : "Choose more objects. Use Tab and Space, or tap an object.",
      );
    },
    toggle,
    group: () => {
      if (units.length < 2) return;
      const group = crypto.randomUUID();
      edit((all) => groupedObjects(all, chosenIds, group), { touching: chosenIds });
      choose(chosenIds);
      focusStage(chosenIds[0]);
      announce(`Grouped ${chosenIds.length} objects`);
    },
    ungroup: () => {
      if (!chosen.some(({ group }) => group !== undefined)) return;
      const ids = groupMembers(objects, chosenIds);
      edit((all) => ungroupedObjects(all, ids));
      choose(ids);
      focusStage(chosenIds[0]);
      announce("Ungrouped");
    },
    writing,
    first: here.first,
    start,
    choose,
    write,
    stopWriting,
    change,
    add,
    remove,
    paste,
    focus: focusStage,
    /** The slide's own picture, while its layout still places it. */
    own,
    duplicate: () => paste(chosen, true),
    turn: () => {
      const patches = new Map<string, Partial<SlideObject>>();
      for (const unit of units) {
        for (const [id, change] of turnedGroup(unit, 90)) patches.set(id, change);
      }
      change(chosenIds, patches, { said: "Turned right" });
    },
    layer: (to: Layer) => {
      const ids = chosen.map(({ id }) => id);
      edit((all) => layered(all, ids, to, inside !== undefined), { touching: ids });
      focusStage(ids[0]);
      announce(
        {
          front: "Brought to front",
          forward: "Brought forward",
          backward: "Sent backward",
          back: "Sent to back",
        }[to],
      );
    },
    align: (to: Alignment) =>
      change(
        chosen.map(({ id }) => id),
        aligned(chosen, to, height),
        { said: "Lined up" },
      ),
    distribute: (axis: "x" | "y") =>
      change(
        chosen.map(({ id }) => id),
        distributed(chosen, axis),
        { said: "Spaced evenly" },
      ),
    /** Moves by some steps, or makes larger: what the arrow keys do. */
    nudge: (by: { x: number; y: number }, resize: boolean) => {
      if (!resize) {
        change(chosenIds, (object) => ({ x: object.x + by.x, y: object.y + by.y }), {
          typing: "place",
        });
        return;
      }
      const patches = new Map<string, Partial<SlideObject>>();
      for (const unit of units) {
        if (unit.length > 1) {
          for (const [id, patch] of resizedGroup(
            unit,
            { x: by.x ? 1 : 0, y: by.y ? 1 : 0 },
            by,
            false,
          ))
            patches.set(id, patch);
          continue;
        }
        const object = unit[0] as SlideObject;
        const width = Math.max(isLine(object) ? 0 : 12, object.width + by.x);
        const height = Math.max(isLine(object) ? 0 : 12, object.height + by.y);
        if (!object.image || !object.width || !object.height)
          patches.set(object.id, { width, height });
        else {
          const scale = by.x ? width / object.width : height / object.height;
          patches.set(object.id, {
            width: Math.max(1, Math.round(object.width * scale)),
            height: Math.max(1, Math.round(object.height * scale)),
          });
        }
      }
      change(chosenIds, patches, { typing: "size" });
    },
  };
}
