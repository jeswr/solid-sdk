// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Choosing, moving, resizing and writing in the objects on the slide being edited. */
import type { SlideObject } from "@jeswr/solid-slides";
import type { Editor } from "@tiptap/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { SLIDE_WIDTH } from "../lib/design";
import { groupMembers, groupsOf } from "../lib/groups";
import {
  bounds,
  edgesOf,
  type Guide,
  groupFrame,
  type Handle,
  holdsText,
  isLine,
  isTextBox,
  keepProportions,
  lineBetween,
  lineEnds,
  objectName,
  PADDING,
  type Point,
  resized,
  resizedGroup,
  snap,
  snapLines,
  turnedGroup,
  turnedTo,
} from "../lib/objects";
import { ObjectMenu } from "./object-tools";
import { SlideTextField } from "./slide-fields";
import { ObjectView, placeOf } from "./slide-objects";
import type { ObjectEditing } from "./use-objects";

type Grip = "move" | "turn" | Handle | { end: 0 | 1 };
/** How near, on screen, something has to come to a line to stick to it. */
const REACH = 6;
/** How far a press may wander and still be a click. */
const CLICK = 4;

/** Follows the pointer; the slide only changes when it is let go, as one step to undo. */
export function useObjectDrag(
  editing: ObjectEditing,
  stage: RefObject<HTMLElement | null>,
  height: number,
) {
  const [preview, setPreview] = useState<ReadonlyMap<string, Partial<SlideObject>>>();
  const [guides, setGuides] = useState<readonly Guide[]>([]);
  const latest = useRef(editing);
  latest.current = editing;
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);
  const start = (
    event: ReactPointerEvent,
    grip: Grip,
    ids: readonly string[],
    onClick?: () => void,
  ) => {
    const { objects, slideId, inside } = latest.current;
    const movingIds = new Set(ids);
    const moving = objects.filter(({ id }) => movingIds.has(id));
    const [only] = moving;
    if (!stage.current || !only) return;
    const several = moving.length > 1;
    const box = groupFrame(moving);
    const frame = several ? box : only;
    const { pointerId, clientX, clientY } = event;
    /** Where the pointer is on the slide; measured each time, as the page may move under it. */
    const at = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
      const box = (stage.current as HTMLElement).getBoundingClientRect();
      const scale = box.width / SLIDE_WIDTH;
      return { x: (clientX - box.x) / scale, y: (clientY - box.y) / scale };
    };
    const from = at(event);
    const lines = snapLines(
      groupsOf(objects.filter((object) => !movingIds.has(object.id)))
        .filter((unit) => unit.length > 1 || !isLine(unit[0] as SlideObject))
        .map(groupFrame),
      height,
    );
    let patches: Map<string, Partial<SlideObject>> | undefined;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      if (!patches && Math.hypot(event.clientX - clientX, event.clientY - clientY) < CLICK) return;
      const to = at(event);
      let by = { x: to.x - from.x, y: to.y - from.y };
      const reach =
        event.ctrlKey || event.metaKey
          ? -1
          : (REACH * SLIDE_WIDTH) / (stage.current as HTMLElement).getBoundingClientRect().width;
      let found: Guide[] = [];
      const stick = (edges: Parameters<typeof snap>[0]) => {
        const { by: nudge, guides } = snap(edges, lines, reach);
        found = guides;
        return nudge;
      };
      if (grip === "move") {
        if (event.shiftKey)
          by = Math.abs(by.x) > Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y };
        const nudge = stick(edgesOf({ ...box, x: box.x + by.x, y: box.y + by.y }));
        if (event.shiftKey) {
          if (!by.x) nudge.x = 0;
          if (!by.y) nudge.y = 0;
        }
        patches = new Map(
          moving.map((object) => [
            object.id,
            {
              x: Math.round(object.x + by.x + nudge.x),
              y: Math.round(object.y + by.y + nudge.y),
            },
          ]),
        );
      } else if (grip === "turn") {
        const rotation = turnedTo(frame, to, event.shiftKey);
        patches = several ? turnedGroup(moving, rotation) : new Map([[only.id, { rotation }]]);
      } else if ("end" in grip) {
        const ends = lineEnds(only);
        const other = ends[1 - grip.end] as Point;
        const old = ends[grip.end] as Point;
        let next = { x: old.x + by.x, y: old.y + by.y };
        if (event.shiftKey) {
          // Straight across, straight down or halfway between.
          const angle =
            (Math.round(Math.atan2(next.y - other.y, next.x - other.x) / (Math.PI / 4)) * Math.PI) /
            4;
          const length = Math.hypot(next.x - other.x, next.y - other.y);
          next = { x: other.x + Math.cos(angle) * length, y: other.y + Math.sin(angle) * length };
        } else {
          const nudge = stick({ x: [next.x], y: [next.y] });
          next = { x: next.x + nudge.x, y: next.y + nudge.y };
        }
        patches = new Map([
          [only.id, grip.end ? lineBetween(other, next) : lineBetween(next, other)],
        ]);
      } else {
        const keep = (several ? keepProportions(moving) : !!only.image) || event.shiftKey;
        if ((several || !only.rotation) && !keep) {
          const nudge = stick({
            x: grip.x ? [frame.x + (grip.x > 0 ? frame.width : 0) + by.x] : [],
            y: grip.y ? [frame.y + (grip.y > 0 ? frame.height : 0) + by.y] : [],
          });
          by = { x: by.x + nudge.x, y: by.y + nudge.y };
        }
        patches = several
          ? resizedGroup(moving, grip, by, keep)
          : new Map([[only.id, resized(only, grip, by, keep)]]);
      }
      setPreview(patches);
      setGuides(found);
    };
    const end = (keep: boolean) => {
      stop.current?.();
      setPreview(undefined);
      setGuides([]);
      if (!keep || slideId !== latest.current.slideId) return;
      if (!patches) {
        onClick?.();
        return;
      }
      // A member may have joined, or another tab changed a property we are about to set.
      // Independent edits, including typing during a move, still go through.
      const current = latest.current.objects;
      const byId = new Map(current.map((object) => [object.id, object]));
      const movingGroup = inside === undefined || several;
      const changed = moving.some((before) => {
        const now = byId.get(before.id);
        const fields = Object.keys(patches?.get(before.id) ?? {}) as (keyof SlideObject)[];
        return (
          !now ||
          before.group !== now.group ||
          before.x !== now.x ||
          before.y !== now.y ||
          before.width !== now.width ||
          before.height !== now.height ||
          before.rotation !== now.rotation ||
          fields.some((key) => before[key] !== now[key])
        );
      });
      if (changed || (movingGroup && groupMembers(current, ids).length !== moving.length)) {
        latest.current.announce("The selection changed. Try again.");
        return;
      }
      latest.current.change(ids, patches, {
        said: grip === "move" ? "Moved" : grip === "turn" ? "Turned" : "Resized",
      });
    };
    const up = (event: PointerEvent) => event.pointerId === pointerId && end(true);
    const cancel = (event: PointerEvent) => event.pointerId === pointerId && end(false);
    const abandon = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    };
    stop.current?.();
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("keydown", abandon, true);
    stop.current = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("keydown", abandon, true);
      stop.current = undefined;
    };
  };
  const shown = useCallback(
    (object: SlideObject): SlideObject => ({ ...object, ...preview?.get(object.id) }),
    [preview],
  );
  /** A hit on a member acts on the same selection, whether above the slide text or under it. */
  const press = (event: ReactPointerEvent, object: SlideObject, behind = false) => {
    const { id, group } = object;
    const chosen = editing.selected.has(id);
    const inside = editing.inside !== undefined && editing.inside === group;
    const select = () => editing.choose([id], inside ? group : undefined);
    if (event.button !== 0 || !event.isPrimary) {
      if (!chosen) select();
      return;
    }
    const ids = chosen ? editing.chosenIds : inside ? [id] : groupMembers(editing.objects, [id]);
    if (event.shiftKey || editing.picking) {
      if (!chosen || editing.picking) editing.toggle(id);
      else start(event, "move", ids, () => editing.toggle(id));
      return;
    }
    // The first tap chooses. A swipe that starts on an unselected object can still scroll.
    if (event.pointerType === "touch" && !chosen && !behind) return;
    if (!chosen) select();
    start(event, "move", ids, () => {
      if (chosen && ids.length === 1 && holdsText(object)) editing.write(id);
      else if (
        chosen &&
        (event.pointerType === "touch" || behind) &&
        !inside &&
        editing.names.has(id)
      )
        editing.enter(id);
      else select();
    });
  };
  return { start, shown, guides, press };
}
export type ObjectDrag = ReturnType<typeof useObjectDrag>;

function ObjectButton({
  object,
  editing,
  drag,
  help,
  coarse,
  onDescribe,
}: {
  object: SlideObject;
  editing: ObjectEditing;
  drag: ObjectDrag;
  help: string;
  coarse: boolean;
  onDescribe: () => void;
}) {
  const { id } = object;
  const chosen = editing.selected.has(id);
  const ids = editing.chosenIds;
  const name = editing.names.get(id);
  const inside = name && editing.inside === object.group;
  const select = () => editing.choose([id], inside ? object.group : undefined);
  const pressed = useRef(false);
  const toggled = useRef(false);
  const edit = (first?: string) => {
    if (name && !inside && !first) editing.enter(id);
    else if (holdsText(object)) editing.write(id, first);
  };
  const onPointerDown = (event: ReactPointerEvent) => {
    pressed.current = true;
    toggled.current = event.shiftKey || editing.picking;
    drag.press(event, object);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const command = event.metaKey || event.ctrlKey;
    // While choosing several, Tab crosses the text layer without focusing a field
    // (which would cancel the selection). Leave both ends of the tab order open.
    if (editing.picking && event.key === "Tab" && !command && !event.altKey) {
      const stage = event.currentTarget.closest(".sld-editing");
      const buttons = Array.from(
        stage?.querySelectorAll<HTMLButtonElement>(".sld-object-hit") ?? [],
      );
      const next = buttons[buttons.indexOf(event.currentTarget) + (event.shiftKey ? -1 : 1)];
      if (next) {
        event.preventDefault();
        next.focus();
      }
      return;
    }
    const step = event.shiftKey ? 1 : 10;
    const arrow = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    }[event.key];
    const key = event.key.toLowerCase();
    if (arrow && !command) editing.nudge(arrow, event.altKey);
    else if (command && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      const up = event.key === "ArrowUp";
      editing.layer(event.shiftKey ? (up ? "front" : "back") : up ? "forward" : "backward");
    } else if (event.key === "Delete" || event.key === "Backspace") editing.remove(ids);
    else if (command && key === "d") editing.duplicate();
    else if (command && !event.altKey && key === "g") {
      if (event.shiftKey) editing.ungroup();
      else editing.group();
    } else if (command && key === "a") editing.choose(editing.objects.map((entry) => entry.id));
    else if (event.key === "Escape") {
      if (inside) editing.leave();
      else if (editing.picking) editing.pickSeveral();
      else {
        editing.choose([]);
        editing.focus();
      }
    } else if (event.key === " " && (editing.picking || event.shiftKey)) editing.toggle(id);
    else if (event.key === " " && !chosen) select();
    else if (event.key === "Enter" || event.key === "F2" || event.key === " ") edit();
    else if (event.key.length === 1 && !command && !event.altKey && holdsText(object))
      edit(event.key);
    else return;
    event.preventDefault();
  };
  const button = (
    <button
      type="button"
      className="sld-object-hit"
      data-object={id}
      data-chosen={chosen || undefined}
      data-member={name ? "" : undefined}
      data-line={isLine(object) || undefined}
      aria-pressed={chosen}
      aria-label={name ? `${objectName(object)}, ${name}` : objectName(object)}
      aria-describedby={help}
      style={placeOf(object)}
      onPointerDown={onPointerDown}
      onPointerCancel={() => {
        pressed.current = false;
        toggled.current = false;
      }}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (!pressed.current && !chosen && !editing.picking) select();
      }}
      onBlur={() => {
        pressed.current = false;
      }}
      onClick={(event) => {
        // A tap, or the press a screen reader makes.
        if (event.detail === 0 && editing.picking) editing.toggle(id);
        else if (!event.shiftKey && !editing.picking && !toggled.current) {
          if (!chosen) select();
          else if (event.detail === 0 && name && !inside) editing.enter(id);
        }
        event.currentTarget.focus({ preventScroll: true });
        pressed.current = false;
        toggled.current = false;
      }}
      onDoubleClick={(event) => {
        if (name && !inside && !editing.picking && !event.shiftKey) editing.enter(id);
      }}
    >
      {isLine(object) && <LineTarget line={object} />}
    </button>
  );
  return (
    <ObjectMenu member={id} editing={editing} disabled={coarse} onDescribe={onDescribe}>
      {button}
    </ObjectMenu>
  );
}
/** A line is thin: this is the part of its box that can be pressed. */
function LineTarget({ line }: { line: SlideObject }) {
  const [from, to] = lineEnds({ ...line, x: 0, y: 0 });
  return (
    <svg aria-hidden="true" width={line.width} height={line.height}>
      <path d={`M${from.x} ${from.y}L${to.x} ${to.y}`} />
    </svg>
  );
}
function ObjectEditor({
  object,
  editing,
  onEditor,
  onLink,
}: {
  object: SlideObject;
  editing: ObjectEditing;
  onEditor: (editor: Editor | null, focused: boolean) => void;
  onLink: () => void;
}) {
  const { id, text = "", height } = object;
  const grows = isTextBox(object);
  const field = useRef<HTMLDivElement>(null);
  const { change, first } = editing;
  // Grow for words entered here. Opening a fitted box, undo or an incoming edit
  // must leave the author's chosen size alone.
  const measuredText = useRef<{ text: string; typing: string }>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a measurement belongs to the text just entered.
  useLayoutEffect(() => {
    const entered = measuredText.current;
    measuredText.current = undefined;
    if (entered?.text !== text) return;
    const words = field.current?.closest<HTMLElement>(".sld-fit")?.offsetHeight ?? 0;
    const needed = Math.ceil(words + 2 * PADDING.y);
    if (grows && needed > height) change([id], { height: needed }, { typing: entered.typing });
  }, [text, object.width, object.textSize, height]);
  const started = useRef(false);
  /** Letters typed before the editor is there to take them, starting with the one that began it. */
  const early = useRef(first ?? "");
  const ready = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const type = (event: globalThis.KeyboardEvent) => {
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      early.current += event.key;
      event.preventDefault();
      event.stopPropagation();
    };
    addEventListener("keydown", type, true);
    ready.current = () => removeEventListener("keydown", type, true);
    return ready.current;
  }, []);
  return (
    <ObjectView
      object={grows ? { ...object, height: Math.max(height, 4000) } : object}
      mode="stage"
    >
      <div ref={field} className="sld-writing">
        <SlideTextField
          value={text}
          label={`Text in ${objectName(object).split(":", 1)[0]?.toLowerCase()}`}
          placeholder="Type here"
          onChange={(markdown, separate) => {
            // A merge, split or colour change gets its own undo step. If the box
            // grows to fit, include that measurement in the very same step.
            const typing = separate ? crypto.randomUUID() : "text";
            measuredText.current = { text: markdown, typing };
            change([id], { text: markdown }, { typing });
          }}
          onEditor={(editor, focused) => {
            onEditor(editor, focused);
            if (!editor || started.current) return;
            started.current = true;
            // Once the words are there, so that the cursor goes after them.
            requestAnimationFrame(() => {
              ready.current?.();
              if (editor.isDestroyed) return;
              const text = early.current;
              // At once, as the next letter may be on its way.
              editor.view.focus();
              const doc = editor.state.doc;
              // A new standalone table starts in its first heading. Existing prose starts at the end.
              editor.commands.setTextSelection(
                doc.firstChild?.type.name === "table" ? 4 : doc.content.size,
              );
              if (text) editor.commands.insertContent({ type: "text", text });
            });
          }}
          onLink={onLink}
        />
      </div>
    </ObjectView>
  );
}
/** The objects behind the slide's text, or those in front of it, each with a button to choose it. */
export function ObjectLayer({
  behind,
  editing,
  drag,
  help,
  coarse,
  onDescribe,
  onEditor,
  onLink,
}: {
  behind: boolean;
  editing: ObjectEditing;
  drag: ObjectDrag;
  help: string;
  coarse: boolean;
  onDescribe: () => void;
  onEditor: (editor: Editor | null, focused: boolean) => void;
  onLink: () => void;
}) {
  return editing.drawn
    .filter((object) => !!object.behindText === behind)
    .map((stored) => {
      const object = drag.shown(stored);
      if (editing.writing?.id === object.id)
        return (
          <ObjectEditor
            key={object.id}
            object={object}
            editing={editing}
            onEditor={onEditor}
            onLink={onLink}
          />
        );
      return (
        <div key={object.id} className="sld-object-pair">
          <ObjectView
            object={object}
            mode="stage"
            onSize={stored === editing.own ? editing.onSize : undefined}
          />
          {editing.objects.includes(stored) && (
            <ObjectButton
              object={object}
              editing={editing}
              drag={drag}
              help={help}
              coarse={coarse}
              onDescribe={onDescribe}
            />
          )}
        </div>
      );
    });
}

const CORNERS: readonly (Handle & { name: string })[] = [
  { x: -1, y: -1, name: "nw" },
  { x: 1, y: -1, name: "ne" },
  { x: -1, y: 1, name: "sw" },
  { x: 1, y: 1, name: "se" },
];
const EDGES: readonly (Handle & { name: string })[] = [
  { x: 0, y: -1, name: "n" },
  { x: -1, y: 0, name: "w" },
  { x: 1, y: 0, name: "e" },
  { x: 0, y: 1, name: "s" },
];
/** The outline and handles of what is chosen, over the slide so that they are never cut off. */
export function ObjectFrames({
  editing,
  drag,
  height,
}: {
  editing: ObjectEditing;
  drag: ObjectDrag;
  height: number;
}) {
  const share = (value: number, of: number) => `${(value / of) * 100}%`;
  const styleOf = ({ x, y, width, height: h, rotation }: SlideObject): CSSProperties => ({
    left: share(x, SLIDE_WIDTH),
    top: share(y, height),
    width: share(width, SLIDE_WIDTH),
    height: share(h, height),
    ...(rotation ? { rotate: `${rotation}deg` } : {}),
  });
  const single = editing.units.length === 1;
  const inside =
    editing.inside === undefined
      ? []
      : editing.objects.filter((item) => item.group === editing.inside).map(drag.shown);
  return (
    // The keyboard does all of this from the object itself.
    <div className="sld-frames" aria-hidden="true">
      {inside.length > 1 && (
        <div className="sld-group-outline" style={styleOf({ id: "", ...groupFrame(inside) })} />
      )}
      {editing.units.map((unit) => {
        const members = unit.map(drag.shown);
        const grouped = members.length > 1;
        const first = members[0] as SlideObject;
        const object: SlideObject = grouped ? { id: first.id, ...groupFrame(members) } : first;
        const { id } = object;
        const grip = (kind: Grip) => ({
          onPointerDown: (event: ReactPointerEvent) => {
            if (event.button !== 0 || !event.isPrimary) return;
            // The focus stays where it is, in the text or on the object.
            event.preventDefault();
            event.stopPropagation();
            drag.start(
              event,
              kind,
              members.map((item) => item.id),
            );
          },
        });
        if (isLine(object))
          return (
            <div key={id} className="sld-select" data-line="" style={styleOf(object)}>
              {lineEnds({ ...object, x: 0, y: 0 }).map((end, at) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: the start and the end.
                  key={at}
                  className="sld-grip"
                  data-end={at}
                  style={{
                    left: object.width ? share(end.x, object.width) : 0,
                    top: object.height ? share(end.y, object.height) : 0,
                  }}
                  {...(single ? grip({ end: at as 0 | 1 }) : {})}
                />
              ))}
            </div>
          );
        return (
          <div
            key={id}
            className="sld-select"
            data-group={grouped || undefined}
            style={styleOf(object)}
          >
            {(editing.writing?.id === id || (single && grouped)) &&
              EDGES.map(({ name }) => (
                <span key={name} className="sld-edge" data-side={name} {...grip("move")} />
              ))}
            {single && (
              <>
                {[
                  ...CORNERS,
                  ...(object.image || (grouped && keepProportions(members)) ? [] : EDGES),
                ].map(({ name, x, y }) => (
                  <span
                    key={name}
                    className="sld-grip"
                    data-grip={name}
                    style={{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%` }}
                    {...grip({ x, y })}
                  />
                ))}
                <span
                  className="sld-turn"
                  data-below={bounds(object).y < 60 || undefined}
                  {...grip("turn")}
                />
              </>
            )}
          </div>
        );
      })}
      {drag.guides.map(({ axis, at }) => (
        <span
          key={axis}
          className="sld-guide"
          data-axis={axis}
          style={axis === "x" ? { left: share(at, SLIDE_WIDTH) } : { top: share(at, height) }}
        />
      ))}
    </div>
  );
}
