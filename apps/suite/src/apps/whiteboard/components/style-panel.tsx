// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type Alignment,
  canHoldLabel,
  frameName,
  type SceneElement,
} from "@jeswr/excalidraw-scene";
import {
  Button,
  IconButton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@jeswr/suite-ui";
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  CornerDownRight,
  Group,
  LayoutGrid,
  Lock,
  LockOpen,
  type LucideIcon,
  Minus,
  Paintbrush,
  PaintRoller,
  Spline,
  TextCursorInput,
  Trash2,
  Ungroup,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { typedLink } from "../lib/links";
import { BLACK, FILLS, HIGHLIGHTS, STROKES } from "../lib/palette";
import { type DrawStyle, isPen, type StyleKey } from "../state/style";
import { usePhone } from "./use-phone";

export interface PanelActions {
  duplicate: () => void;
  remove: () => void;
  group: () => void;
  ungroup: () => void;
  front: () => void;
  back: () => void;
  lock: (locked: boolean) => void;
  connect: () => void;
  write: () => void;
  align: (to: Alignment) => void;
  distribute: (axis: "x" | "y") => void;
  tidy: () => void;
  copyStyle: () => void;
  /** Absent until a style has been copied. */
  pasteStyle: (() => void) | undefined;
  link: (link: string | null) => void;
  name: (name: string) => void;
  resize: (width: number, height: number) => void;
  turn: (degrees: number) => void;
}
interface PanelProps {
  style: DrawStyle;
  /** The kind of shape or tool this is for, or "" for several shapes. */
  kind: string;
  keys: ReadonlySet<StyleKey>;
  selected: SceneElement[];
  canConnect: boolean;
  onStyle: (style: Partial<DrawStyle>) => void;
  actions: PanelActions;
}
const hexOf = (colour: string) => (/^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : BLACK);

function Swatches({
  label,
  value,
  colours,
  none,
  onChange,
}: {
  label: string;
  value: string;
  colours: readonly { name: string; hex: string }[];
  none?: boolean;
  onChange: (colour: string) => void;
}) {
  const all = none ? [{ name: "None", hex: "transparent" }, ...colours] : colours;
  const custom = !all.some(({ hex }) => hex === value);
  return (
    <fieldset className="wb-field">
      <legend>{label}</legend>
      <div className="wb-swatches">
        {all.map(({ name, hex }) => (
          <button
            key={hex}
            type="button"
            className="wb-swatch"
            data-none={hex === "transparent" ? "" : undefined}
            style={{ backgroundColor: hex }}
            aria-label={name}
            title={name}
            aria-pressed={value === hex}
            onClick={() => onChange(hex)}
          />
        ))}
        <label
          className="wb-swatch wb-swatch-custom"
          title="Another colour"
          data-chosen={custom ? "" : undefined}
        >
          <input
            type="color"
            aria-label={`${label}: another colour`}
            value={hexOf(value)}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
      </div>
    </fieldset>
  );
}
function Choices<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; name: string; show?: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="wb-field">
      <legend>{label}</legend>
      <div className="wb-choices">
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={value === option.value}
            {...(option.show ? { "aria-label": option.name, title: option.name } : {})}
            onClick={() => onChange(option.value)}
          >
            {option.show ?? option.name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
/** A field kept when a person leaves it or presses Enter, so half a word is never saved. */
function TypedField({
  label,
  value,
  placeholder,
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  /** False when it can't be used, and stays for the person to put right. */
  onSave: (value: string) => boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const save = () => {
    if (draft === null || draft === value) return setDraft(null);
    const good = onSave(draft);
    setWrong(!good);
    if (good) setDraft(null);
  };
  // Choosing another shape takes the field away before it has lost the focus.
  const last = useRef(save);
  last.current = save;
  useEffect(() => () => last.current(), []);
  return (
    <label className="wb-field">
      <span>{label}</span>
      <input
        className="wb-link-field"
        value={draft ?? value}
        placeholder={placeholder}
        aria-invalid={wrong || undefined}
        maxLength={2000}
        onChange={(event) => {
          setWrong(false);
          setDraft(event.target.value);
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.key !== "Enter") return;
          event.preventDefault();
          save();
        }}
      />
      {wrong && <span role="alert">That isn’t a web address.</span>}
    </label>
  );
}
const stroke = (width: number, dash?: string) => (
  <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true">
    <line
      x1="3"
      x2="21"
      y1="6"
      y2="6"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeDasharray={dash}
    />
  </svg>
);
const NAMES = ["Thin", "Medium", "Thick", "Extra thick"];
const widths = (values: readonly number[]) =>
  values.map((value, i) => ({
    value,
    name: NAMES[i] as string,
    show: stroke([1, 2, 4, 7][i] as number),
  }));
/** Ink is drawn several times wider than a line of the same number, as in Excalidraw. */
const WIDTHS = {
  shape: widths([1, 2, 4, 8]),
  freedraw: widths([0.5, 1, 2, 4]),
  highlighter: widths([2, 4, 6, 10]),
};
const ALIGNMENTS: readonly { to: Alignment; label: string; icon: LucideIcon }[] = [
  { to: "left", label: "Align left edges", icon: AlignStartVertical },
  { to: "centre", label: "Align centres", icon: AlignCenterVertical },
  { to: "right", label: "Align right edges", icon: AlignEndVertical },
  { to: "top", label: "Align top edges", icon: AlignStartHorizontal },
  { to: "middle", label: "Align middles", icon: AlignCenterHorizontal },
  { to: "bottom", label: "Align bottom edges", icon: AlignEndHorizontal },
];
function Measure({
  label,
  name,
  value,
  min,
  onChange,
}: {
  label: string;
  name: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="wb-measure">
      <span aria-hidden="true">{label}</span>
      <input
        aria-label={name}
        type="number"
        min={min}
        max="10000"
        value={Math.round(value)}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (event.target.value !== "" && next >= min && next <= 10000) onChange(next);
        }}
      />
    </label>
  );
}
function Actions({ selected, actions }: PanelProps) {
  const locked = selected.some((e) => e.locked);
  const several = selected.length > 1;
  const button = (label: string, Icon: LucideIcon, run: () => void) => (
    <IconButton key={label} label={label} variant="ghost" onClick={run}>
      <Icon size={17} aria-hidden="true" />
    </IconButton>
  );
  if (locked)
    return (
      <div className="wb-actions">
        <Button variant="outline" size="sm" onClick={() => actions.lock(false)}>
          <LockOpen size={16} aria-hidden="true" />
          Unlock
        </Button>
      </div>
    );
  return (
    <fieldset className="wb-field">
      <legend>Arrange</legend>
      <div className="wb-actions">
        {several && button("Group selection", Group, actions.group)}
        {selected.some((e) => e.groupIds.length > 0) &&
          button("Ungroup selection", Ungroup, actions.ungroup)}
        {button("Bring to front", ArrowUpToLine, actions.front)}
        {button("Send to back", ArrowDownToLine, actions.back)}
        {button("Copy style", Paintbrush, actions.copyStyle)}
        {actions.pasteStyle && button("Paste style", PaintRoller, actions.pasteStyle)}
        {several && button("Tidy up", LayoutGrid, actions.tidy)}
        {several &&
          ALIGNMENTS.map(({ to, label, icon }) => button(label, icon, () => actions.align(to)))}
        {selected.length > 2 && (
          <>
            {button("Space evenly across", AlignHorizontalSpaceBetween, () =>
              actions.distribute("x"),
            )}
            {button("Space evenly down", AlignVerticalSpaceBetween, () => actions.distribute("y"))}
          </>
        )}
      </div>
    </fieldset>
  );
}
/** The actions used most, kept outside the sheet on a phone. */
function QuickActions({ selected, canConnect, actions }: PanelProps) {
  const only = selected.length === 1 ? selected[0] : undefined;
  return (
    <>
      {only && (only.type === "text" || canHoldLabel(only)) && (
        <IconButton
          label={only.type === "text" ? "Edit text" : "Edit label"}
          variant="ghost"
          onClick={actions.write}
        >
          <TextCursorInput size={17} aria-hidden="true" />
        </IconButton>
      )}
      {canConnect && (
        <IconButton label="Connect with an arrow" variant="ghost" onClick={actions.connect}>
          <Spline size={17} aria-hidden="true" />
        </IconButton>
      )}
      <IconButton label="Lock" variant="ghost" onClick={() => actions.lock(true)}>
        <Lock size={17} aria-hidden="true" />
      </IconButton>
      <IconButton label="Duplicate selection" variant="ghost" onClick={actions.duplicate}>
        <Copy size={17} aria-hidden="true" />
      </IconButton>
      <IconButton label="Delete selection" variant="ghost" onClick={actions.remove}>
        <Trash2 size={17} aria-hidden="true" />
      </IconButton>
    </>
  );
}
function Appearance({ style, kind, keys, onStyle }: PanelProps) {
  const has = (key: StyleKey) => keys.has(key);
  return (
    <>
      {has("strokeColor") && (
        <Swatches
          label={has("strokeWidth") ? "Line colour" : "Text colour"}
          value={style.strokeColor}
          colours={kind === "highlighter" ? HIGHLIGHTS : STROKES}
          onChange={(strokeColor) => onStyle({ strokeColor })}
        />
      )}
      {has("backgroundColor") && (
        <Swatches
          label="Fill colour"
          value={style.backgroundColor}
          colours={FILLS}
          none
          onChange={(backgroundColor) => onStyle({ backgroundColor })}
        />
      )}
      {has("fillStyle") && style.backgroundColor !== "transparent" && (
        <Choices
          label="Fill"
          value={style.fillStyle}
          options={[
            { value: "solid", name: "Solid" },
            { value: "hachure", name: "Lines" },
            { value: "cross-hatch", name: "Crossed" },
          ]}
          onChange={(fillStyle) => onStyle({ fillStyle })}
        />
      )}
      {has("strokeWidth") && (
        <Choices
          label="Line width"
          value={style.strokeWidth}
          options={WIDTHS[isPen(kind) ? kind : "shape"]}
          onChange={(strokeWidth) => onStyle({ strokeWidth })}
        />
      )}
      {has("strokeStyle") && (
        <Choices
          label="Line style"
          value={style.strokeStyle}
          options={[
            { value: "solid", name: "Solid line", show: stroke(2) },
            { value: "dashed", name: "Dashed line", show: stroke(2, "5 4") },
            { value: "dotted", name: "Dotted line", show: stroke(2, "0.1 4") },
          ]}
          onChange={(strokeStyle) => onStyle({ strokeStyle })}
        />
      )}
      {has("roughness") && (
        <Choices
          label="Drawn"
          value={style.roughness}
          options={[
            { value: 0, name: "Neat" },
            { value: 1, name: "By hand" },
          ]}
          onChange={(roughness) => onStyle({ roughness })}
        />
      )}
      {has("path") && (
        <Choices
          label={kind === "line" ? "Line shape" : "Arrow shape"}
          value={style.path}
          options={[
            { value: "straight", name: "Straight", show: <Minus size={16} /> },
            { value: "curved", name: "Curved", show: <Spline size={16} /> },
            ...(kind === "line"
              ? []
              : [{ value: "elbow", name: "Elbow", show: <CornerDownRight size={16} /> } as const]),
          ]}
          onChange={(path) => onStyle({ path })}
        />
      )}
      {has("rounded") && (
        <Choices
          label="Corners"
          value={style.rounded}
          options={[
            { value: false, name: "Square" },
            { value: true, name: "Round" },
          ]}
          onChange={(rounded) => onStyle({ rounded })}
        />
      )}
      {(["startArrowhead", "endArrowhead"] as const).map(
        (end) =>
          has(end) && (
            <Choices
              key={end}
              label={end === "startArrowhead" ? "Start of arrow" : "End of arrow"}
              value={style[end] ?? "none"}
              options={[
                { value: "none", name: "None" },
                { value: "arrow", name: "Open" },
                { value: "triangle", name: "Filled" },
              ]}
              onChange={(head) => onStyle({ [end]: head === "none" ? null : head })}
            />
          ),
      )}
      {has("fontSize") && (
        <Choices
          label="Text size"
          value={style.fontSize}
          options={[
            { value: 16, name: "Small", show: "S" },
            { value: 20, name: "Medium text", show: "M" },
            { value: 28, name: "Large", show: "L" },
            { value: 36, name: "XL, extra large", show: "XL" },
          ]}
          onChange={(fontSize) => onStyle({ fontSize })}
        />
      )}
      {has("textAlign") && (
        <Choices
          label="Text alignment"
          value={style.textAlign}
          options={[
            { value: "left", name: "Align text left", show: <AlignLeft size={16} /> },
            { value: "center", name: "Centre text", show: <AlignCenter size={16} /> },
            { value: "right", name: "Align text right", show: <AlignRight size={16} /> },
          ]}
          onChange={(textAlign) => onStyle({ textAlign })}
        />
      )}
      {has("opacity") && (
        <label className="wb-field">
          <span>Opacity</span>
          <input
            aria-label="Opacity"
            type="range"
            min="10"
            max="100"
            step="10"
            value={style.opacity}
            onChange={(event) => onStyle({ opacity: Number(event.target.value) })}
          />
        </label>
      )}
    </>
  );
}
function Measurements({ selected, actions }: PanelProps) {
  const only = selected.length === 1 ? selected[0] : undefined;
  if (!only) return null;
  return (
    <fieldset className="wb-field">
      <legend>Size and angle</legend>
      <div className="wb-measures">
        <Measure
          label="W"
          name="Shape width"
          min={1}
          value={only.width}
          onChange={(width) => actions.resize(width, only.height)}
        />
        <Measure
          label="H"
          name="Shape height"
          min={1}
          value={only.height}
          onChange={(height) => actions.resize(only.width, height)}
        />
        <Measure
          label="°"
          name="Shape angle"
          min={0}
          value={(only.angle * 180) / Math.PI}
          onChange={(degrees) => actions.turn(degrees)}
        />
      </div>
    </fieldset>
  );
}

function Arrangement(props: PanelProps) {
  const { selected, actions } = props;
  const only = selected.length === 1 ? selected[0] : undefined;
  return (
    <>
      {only?.type === "frame" && (
        <TypedField
          key={`${only.id}-name`}
          label="Section name"
          value={frameName(only)}
          onSave={(name) => {
            if (name.trim()) actions.name(name.trim().slice(0, 200));
            return true;
          }}
        />
      )}
      {only && (
        <TypedField
          key={`${only.id}-link`}
          label="Link"
          placeholder="example.org/page"
          value={typeof only.link === "string" ? only.link : ""}
          onSave={(value) => {
            const link = value.trim() ? typedLink(value) : null;
            if (value.trim() && !link) return false;
            actions.link(link);
            return true;
          }}
        />
      )}
      <Measurements {...props} />
      <Actions {...props} />
    </>
  );
}
function Fields(props: PanelProps) {
  if (!props.selected.length || !props.keys.size)
    return (
      <div className="wb-fields">
        {props.selected.length ? <Arrangement {...props} /> : <Appearance {...props} />}
      </div>
    );
  return (
    <Tabs defaultValue="style" className="wb-properties">
      <TabsList aria-label="Selection">
        <TabsTrigger value="style">Style</TabsTrigger>
        <TabsTrigger value="arrange">Arrange</TabsTrigger>
      </TabsList>
      <TabsContent value="style" className="wb-fields">
        <Appearance {...props} />
        <Measurements {...props} />
      </TabsContent>
      <TabsContent value="arrange" className="wb-fields">
        <Arrangement {...props} />
      </TabsContent>
    </Tabs>
  );
}
/** What can be changed about the chosen shapes, or about the next one drawn. */
export function StylePanel(props: PanelProps) {
  const phone = usePhone();
  const { selected, style, keys } = props;
  if (!selected.length && !keys.size) return null;
  if (selected.some((e) => e.locked))
    return (
      <section className={phone ? "wb-quick" : "wb-panel"} aria-label="Style">
        <Actions {...props} />
      </section>
    );
  if (!phone)
    return (
      <section className="wb-panel" aria-label="Style">
        {selected.length > 0 && (
          <div className="wb-actions">
            <QuickActions {...props} />
          </div>
        )}
        <Fields {...props} />
      </section>
    );
  return (
    <section className="wb-quick" aria-label="Style">
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="ghost" className="wb-style-button">
            <span
              className="wb-swatch"
              aria-hidden="true"
              data-none={style.backgroundColor === "transparent" ? "" : undefined}
              style={{
                borderColor: keys.has("strokeColor") ? style.strokeColor : undefined,
                backgroundColor: keys.has("backgroundColor") ? style.backgroundColor : undefined,
              }}
            />
            Style
          </Button>
        </SheetTrigger>
        {selected.length > 0 && <QuickActions {...props} />}
        <SheetContent side="bottom" className="wb-sheet">
          <SheetTitle>Style</SheetTitle>
          <SheetDescription className="wb-hidden">
            {selected.length ? "Changes the selected shapes." : "Used for the next shape."}
          </SheetDescription>
          <Fields {...props} />
        </SheetContent>
      </Sheet>
    </section>
  );
}
