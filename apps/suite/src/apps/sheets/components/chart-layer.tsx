// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { EllipsisVertical } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { saveBlob } from "@/lib/native/save-file";
import { chartModel } from "../lib/charts/model";
import { chartPicture } from "../lib/charts/picture";
import { freePlace, onScreen, placeAt, type Rect, rectOf } from "../lib/charts/place";
import { shiftPlace } from "../lib/charts/range";
import {
  CHART_UNAVAILABLE,
  type ChartPlace,
  type ChartSpec,
  type ChartView,
} from "../lib/charts/spec";
import type { GridLayout, GridView, SheetEngine, Snapshot } from "../lib/contract";
import { downloadBase } from "../lib/download-name";
import { ChartSvg, chartSourceValues } from "./chart-svg";

/** Sheet pixels for one press of an arrow key. */
const STEP = 10;
/** Less than this and a press was not a drag. */
const SLACK = 4;
/** Room for the outline around a chart that nothing covers. */
const OUTLINE = -8;
/** How long the cells may take to get the room of a panel that closed. */
const SETTLE_MS = 250;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const Face = memo(function Face({ spec, snapshot }: { spec: ChartSpec; snapshot: Snapshot }) {
  const { values, error } = chartSourceValues(snapshot, spec);
  return (
    <>
      {spec.title && <p className="sht-chart-title">{spec.title}</p>}
      {error ? <p role="status">{error}</p> : <ChartSvg spec={spec} values={values} />}
    </>
  );
});

/** A chart that is drawn now. */
const boxOf = (view: GridView, id: string) =>
  [...view.host.querySelectorAll<HTMLElement>("[data-chart]")].find(
    (box) => box.dataset.chart === id,
  ) as HTMLElement;

interface Drag {
  spec: ChartSpec;
  place: ChartPlace;
  kind: "move" | "resize" | "scroll";
  pointer: number;
  from: { x: number; y: number };
  last: { x: number; y: number };
  rect: Rect;
  moved: boolean;
}

/** The visible sheet's charts, over its cells. */
export function ChartLayer({
  engine,
  view,
  charts,
  snapshot,
  readOnly,
  wanted,
  onFound,
  onPlace,
  onEdit,
  onDelete,
}: {
  engine: SheetEngine;
  view: GridView;
  charts: readonly ChartView[];
  snapshot: Snapshot;
  readOnly: boolean;
  /** A chart to bring on screen and give the keyboard to. */
  wanted?: string | undefined;
  onFound: () => void;
  onPlace: (expected: Pick<ChartSpec, "id" | "sheetId" | "place">, place: ChartPlace) => boolean;
  onEdit: (spec: ChartSpec) => void;
  onDelete: (spec: ChartSpec, revision?: string) => void;
}) {
  const help = useId();
  const [layout, setLayout] = useState<GridLayout>();
  const [moving, setMoving] = useState<{ id: string; rect: Rect }>();
  const drag = useRef<Drag | undefined>(undefined);
  /** Where charts that nobody placed went, so that typing beside them doesn't move them. */
  const given = useRef(new Map<string, ChartPlace>());
  /** Earlier places, for Ctrl+Z on a chart. */
  const before = useRef<{ id: string; sheetId: string; place: ChartPlace; after: ChartPlace }[]>(
    [],
  );
  // An earlier place stays beside its cells when rows or columns come and go.
  useEffect(
    () =>
      engine.onStructure?.((edit) => {
        before.current = before.current.map((step) =>
          step.sheetId === edit.sheet
            ? { ...step, place: shiftPlace(step.place, edit), after: shiftPlace(step.after, edit) }
            : step,
        );
      }),
    [engine],
  );
  useEffect(() => {
    const read = () => setLayout(view.layout());
    read();
    return view.onLayout(read);
  }, [view]);

  const placed = useMemo(() => {
    if (!layout) return [];
    const here = charts.filter((chart) => chart.sheetId === layout.sheetId);
    const taken = here.flatMap(({ place }) => (place ? [rectOf(place, layout)] : []));
    return here.map((spec) => {
      if (spec.place) return { spec, place: spec.place };
      const key = `${spec.id} ${spec.range}`;
      const place = given.current.get(key) ?? freePlace(spec, snapshot, layout, taken);
      given.current.set(key, place);
      taken.push(rectOf(place, layout));
      return { spec, place };
    });
  }, [charts, snapshot, layout]);

  useEffect(() => {
    if (!wanted || !layout) return;
    const found = placed.find(({ spec }) => spec.id === wanted);
    if (!found) {
      // On another sheet, which this brings up; its layout comes back here.
      const spec = charts.find((chart) => chart.id === wanted);
      if (spec) view.show(spec.sheetId, spec.place ?? { row: 0, column: 0 });
      return;
    }
    const { cells, scale } = layout;
    const { left, top, hidden } = onScreen(rectOf(found.place, layout), layout);
    boxOf(view, wanted).focus({ preventScroll: true });
    if (
      hidden.left > 0 ||
      hidden.top > 0 ||
      left + found.place.width * scale > cells.left + cells.width ||
      top + found.place.height * scale > cells.top + cells.height
    ) {
      // The charts panel may just have closed. The cells get its room a moment later, and then the
      // chart often fits beside its data; moving at once used to push the data off the screen.
      const moving = setTimeout(() => {
        view.show(layout.sheetId, found.place);
        onFound();
      }, SETTLE_MS);
      return () => clearTimeout(moving);
    }
    onFound();
  }, [wanted, layout, placed, charts, view, onFound]);

  if (!layout) return null;
  const { scale } = layout;

  const put = (spec: ChartSpec, from: ChartPlace, rect: Rect) => {
    const place = placeAt(rect, layout);
    if (JSON.stringify(place) === JSON.stringify(from)) return;
    if (onPlace(spec, place))
      before.current.push({ id: spec.id, sheetId: spec.sheetId, place: from, after: place });
  };
  const draw = async (spec: ChartSpec) => {
    const chart = boxOf(view, spec.id).querySelector<SVGSVGElement>(".sht-chart-svg");
    if (!chart) throw new Error("No chart");
    const { legend } = chartModel(spec, chartSourceValues(snapshot, spec).values);
    return chartPicture(chart, { title: spec.title, legend });
  };
  const download = async (spec: ChartSpec) => {
    try {
      const name = downloadBase(spec.title, "Chart");
      await saveBlob(await draw(spec), `${name}.png`, "image/png");
    } catch {
      toast.error("Couldn't download this chart. Try again.");
    }
  };
  const copy = async (spec: ChartSpec) => {
    try {
      // Safari allows this only straight after the press, so it is given the drawing to wait for.
      const picture = draw(spec);
      // Both can fail independently, including a synchronous refusal of ClipboardItem.
      const write = async () =>
        navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
      await Promise.all([picture, write()]);
      toast.success("Chart copied. Paste it in a document, presentation or message.");
    } catch {
      toast.error("Your browser didn't let Sheets copy this chart. Download it as a picture.");
    }
  };
  const press = (
    event: PointerEvent<HTMLElement>,
    kind: "move" | "resize",
    spec: ChartSpec,
    place: ChartPlace,
    rect: Rect,
  ) => {
    const box = event.currentTarget.closest<HTMLElement>("[data-chart]") as HTMLElement;
    // The open menu is outside the chart on the page, though its events come here.
    const target = event.target as Element;
    if (event.button !== 0 || !box.contains(target) || target.closest("button")) return;
    event.stopPropagation();
    // Text being typed in a cell is kept, as when another cell is pressed.
    engine.commitEdit?.();
    // A finger moves the sheet until it has chosen the chart with a tap.
    const chosen = box.contains(document.activeElement);
    const scrolls = event.pointerType === "touch" && !chosen;
    if (!scrolls) {
      event.preventDefault();
      box.focus({ preventScroll: true });
      if (readOnly) return;
    }
    const at = { x: event.clientX, y: event.clientY };
    drag.current = {
      spec,
      place,
      kind: scrolls ? "scroll" : kind,
      pointer: event.pointerId,
      from: at,
      last: at,
      rect,
      moved: false,
    };
    box.setPointerCapture(event.pointerId);
  };
  const follow = (event: PointerEvent<HTMLElement>) => {
    const now = drag.current;
    if (now?.pointer !== event.pointerId) return;
    const x = event.clientX - now.from.x;
    const y = event.clientY - now.from.y;
    now.moved ||= Math.hypot(x, y) >= SLACK;
    if (!now.moved) return;
    if (now.kind === "scroll")
      view.wheel({
        deltaX: now.last.x - event.clientX,
        deltaY: now.last.y - event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    else {
      const by = { x: x / scale, y: y / scale };
      const rect =
        now.kind === "move"
          ? { ...now.rect, left: now.rect.left + by.x, top: now.rect.top + by.y }
          : { ...now.rect, width: now.rect.width + by.x, height: now.rect.height + by.y };
      // What is shown while dragging is what letting go keeps.
      setMoving({ id: now.spec.id, rect: rectOf(placeAt(rect, layout), layout) });
    }
    now.last = { x: event.clientX, y: event.clientY };
  };
  const drop = (event: PointerEvent<HTMLElement>) => {
    const now = drag.current;
    if (now?.pointer !== event.pointerId) return;
    drag.current = undefined;
    if (event.type === "pointerup") {
      if (now.kind === "scroll") {
        if (!now.moved) event.currentTarget.focus({ preventScroll: true });
      } else if (moving) put(now.spec, now.place, moving.rect);
    }
    setMoving(undefined);
  };
  const key = (event: KeyboardEvent<HTMLElement>, spec: ChartView, place: ChartPlace) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Escape") {
      event.preventDefault();
      engine.focus?.();
      return;
    }
    if (readOnly) return;
    if ("unavailable" in spec) {
      if (spec.original && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        onDelete(spec.original, spec.revision);
      }
      return;
    }
    const arrow = ARROWS[event.key];
    const command = event.ctrlKey || event.metaKey;
    if (arrow && !command) {
      const [x, y] = [arrow[0] * STEP, arrow[1] * STEP];
      const rect = rectOf(place, layout);
      put(
        spec,
        place,
        event.shiftKey
          ? { ...rect, width: rect.width + x, height: rect.height + y }
          : { ...rect, left: rect.left + x, top: rect.top + y },
      );
    } else if (event.key === "Enter") onEdit(spec);
    else if (event.key === "Delete" || event.key === "Backspace") onDelete(spec);
    else if (event.key.toLowerCase() === "z" && command && !event.shiftKey) {
      const last = before.current.findLastIndex(({ id }) => id === spec.id);
      const [step] = last < 0 ? [] : before.current.splice(last, 1);
      if (step && !onPlace({ id: step.id, sheetId: step.sheetId, place: step.after }, step.place))
        before.current = before.current.filter(({ id }) => id !== step.id);
    } else return;
    event.preventDefault();
  };

  return createPortal(
    <>
      <p id={help} hidden>
        {readOnly
          ? "Escape goes back to the cells."
          : "Arrow keys move this chart, and with Shift they change its size. Enter edits it, Delete deletes it, and Escape goes back to the cells."}
      </p>
      {placed.map(({ spec, place }) => {
        const name = spec.title || "Untitled chart";
        const rect = moving?.id === spec.id ? moving.rect : rectOf(place, layout);
        const { left, top, hidden } = onScreen(rect, layout);
        const unavailable = "unavailable" in spec;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form's fields
          <div
            key={spec.id}
            role="group"
            aria-label={`Chart: ${name}`}
            aria-describedby={unavailable ? undefined : help}
            data-chart={spec.id}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard moves and sizes it
            tabIndex={0}
            className="sht-chart-box"
            data-fixed={readOnly || unavailable || undefined}
            style={{
              left,
              top,
              width: rect.width,
              height: rect.height,
              transform: `scale(${scale})`,
              clipPath: `inset(${hidden.top || OUTLINE}px ${OUTLINE}px ${OUTLINE}px ${hidden.left || OUTLINE}px)`,
            }}
            onFocus={(event) => {
              const { cells } = layout;
              const away =
                hidden.left >= rect.width ||
                hidden.top >= rect.height ||
                left >= cells.left + cells.width ||
                top >= cells.top + cells.height;
              // The Tab key reached a chart that is scrolled off the screen.
              if (away && event.target === event.currentTarget) view.show(spec.sheetId, place);
            }}
            onPointerDown={
              unavailable ? undefined : (event) => press(event, "move", spec, place, rect)
            }
            onPointerMove={follow}
            onPointerUp={drop}
            onPointerCancel={drop}
            onDoubleClick={
              unavailable
                ? undefined
                : ({ target }) => {
                    if (!readOnly && !(target as Element).closest("button, [role=menu]"))
                      onEdit(spec);
                  }
            }
            onKeyDown={(event) => key(event, spec, place)}
          >
            {unavailable ? (
              <>
                <p className="sht-chart-title">{name}</p>
                <p>{CHART_UNAVAILABLE}</p>
              </>
            ) : (
              <>
                <Face spec={spec} snapshot={snapshot} />
                <div className="sht-chart-tools">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`Options for ${name}`} variant="ghost" size="icon-sm">
                        <EllipsisVertical />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {!readOnly && (
                        <DropdownMenuItem onSelect={() => onEdit(spec)}>
                          Edit chart
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => void copy(spec)}>
                        Copy as picture
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void download(spec)}>
                        Download as picture
                      </DropdownMenuItem>
                      {!readOnly && (
                        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(spec)}>
                          Delete chart
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {!readOnly && (
                  <span
                    className="sht-chart-corner"
                    aria-hidden="true"
                    onPointerDown={(event) => press(event, "resize", spec, place, rect)}
                  />
                )}
              </>
            )}
          </div>
        );
      })}
    </>,
    view.host,
  );
}
