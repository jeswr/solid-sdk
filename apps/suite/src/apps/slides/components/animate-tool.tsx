// AUTHORED-BY Claude Opus 5.6
"use client";
/** The toolbar's panel for what comes onto the slide at each click while presenting. */
import type { Slide } from "@jeswr/solid-slides";
import {
  Button,
  Checkbox,
  IconButton,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
} from "@jeswr/suite-ui";
import { ArrowDown, ArrowUp, Sparkles } from "lucide-react";
import { useId } from "react";
import {
  type Arrival,
  arrivals,
  atClick,
  clickChoices,
  type EntrancePatches,
  saidOf,
  shifted,
  whenName,
  withEffect,
} from "../lib/entrances";
import { ENTRANCES, type Entrance, entranceOf, lastClick } from "../lib/reveal";
import type { ObjectEditing } from "./use-objects";

const NONE = "none";
const EFFECTS = [NONE, ...(Object.keys(ENTRANCES) as Entrance[])] as const;

type Change = (patches: EntrancePatches, said: string) => void;

/** How and when what is chosen comes in. */
function Chosen({
  editing: { chosen, objects },
  points,
  change,
}: {
  editing: ObjectEditing;
  points: number;
  change: Change;
}) {
  const id = useId();
  if (!chosen.length)
    return <p className="sld-animate-hint">Choose something on the slide to animate it.</p>;
  const ids = chosen.map(({ id }) => id);
  const effects = new Set(chosen.map((object) => entranceOf(object) ?? NONE));
  const [effect] = effects.size === 1 ? effects : [""];
  const clicks = new Set(chosen.map(({ entranceClick }) => entranceClick));
  const [click] = clicks.size === 1 ? clicks : [];
  const choices = clickChoices(objects, ids, points);
  const newest = Math.max(points, ...objects.map(({ entranceClick = 0 }) => entranceClick)) + 1;
  return (
    <>
      <fieldset>
        <legend>How it comes in</legend>
        <RadioGroup
          aria-label="How it comes in"
          value={effect as string}
          onValueChange={(value) => {
            const entrance = value === NONE ? undefined : (value as Entrance);
            change(withEffect(objects, ids, entrance, points), saidOf(entrance));
          }}
        >
          {EFFECTS.map((value) => (
            <div key={value}>
              <RadioGroupItem id={`${id}-${value}`} value={value} />
              <Label htmlFor={`${id}-${value}`}>
                {value === NONE ? "None: there from the start" : ENTRANCES[value]}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>
      {!effects.has(NONE) && (
        <div className="sld-animate-when">
          <Label htmlFor={`${id}-when`}>When</Label>
          <select
            id={`${id}-when`}
            value={click ?? ""}
            onChange={({ target }) => {
              const to = Number(target.value);
              change(atClick(objects, ids, to, points), whenName(to));
            }}
          >
            {click === undefined && (
              <option value="" disabled>
                At different times
              </option>
            )}
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {whenName(choice)}
                {choice === newest ? " (new)" : ""}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

/** Everything that comes in, in order; each one can be chosen and moved. */
function Order({
  editing: { chosen, objects, choose },
  points,
  change,
}: {
  editing: ObjectEditing;
  points: number;
  change: Change;
}) {
  const id = useId();
  const list = arrivals(objects);
  const mover = (arrival: Arrival, by: -1 | 1) => {
    const patches = shifted(objects, arrival, by, points);
    const Icon = by < 0 ? ArrowUp : ArrowDown;
    const way = by < 0 ? "earlier" : "later";
    return (
      <IconButton
        label={`Move ${arrival.name} ${way}`}
        variant="ghost"
        size="icon-sm"
        disabled={!patches}
        onClick={({ currentTarget }) => {
          if (!patches) return;
          const to = patches.get(arrival.ids[0] as string)?.entranceClick ?? arrival.click;
          change(patches, whenName(to));
          // Putting the list in its new order can take the focus off the button.
          requestAnimationFrame(() => currentTarget.focus());
        }}
      >
        <Icon aria-hidden="true" size={16} />
      </IconButton>
    );
  };
  return (
    <section className="sld-animate-order" aria-labelledby={id}>
      <h3 id={id}>What comes in</h3>
      {points > 0 && (
        <p>
          The slide's text comes in{" "}
          {points === 1 ? "on click 1" : `one point at a time, on clicks 1 to ${points}`}.
        </p>
      )}
      {list.length ? (
        <ol>
          {list.map((arrival) => (
            <li key={arrival.key}>
              <button
                type="button"
                aria-pressed={arrival.ids.every((id) => chosen.some((object) => object.id === id))}
                onClick={() => choose(arrival.ids)}
              >
                <span>
                  {whenName(arrival.click)}, {ENTRANCES[arrival.entrance].toLowerCase()}
                </span>{" "}
                <span>{arrival.name}</span>
              </button>
              {mover(arrival, -1)}
              {mover(arrival, 1)}
            </li>
          ))}
        </ol>
      ) : (
        !points && <p>Everything is there from the start.</p>
      )}
    </section>
  );
}

export function AnimateTool({
  slide,
  editing,
  open,
  setOpen,
  onPointByPoint,
}: {
  slide: Slide | undefined;
  editing: ObjectEditing;
  open: boolean;
  setOpen: (open: boolean) => void;
  onPointByPoint: (on: boolean) => void;
}) {
  const id = useId();
  // Counting them draws the text, so only for the open panel.
  const points = open && slide?.pointByPoint ? lastClick({ ...slide, objects: [] }) : 0;
  const change: Change = (patches, said) => editing.change([...patches.keys()], patches, { said });
  const [first] = editing.chosen;
  return (
    <Popover open={open && !!slide} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="sld-tool" disabled={!slide}>
          <Sparkles aria-hidden="true" size={18} />
          <span className="sld-tool-label">Animate</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="sld-popover sld-animate"
        aria-label="Animate"
        onCloseAutoFocus={(event) => {
          // Like the other tools for what is chosen; without a choice the button has it again.
          if (!first || editing.writing) return;
          event.preventDefault();
          editing.focus(first.id);
        }}
      >
        <Chosen editing={editing} points={points} change={change} />
        <div className="sld-animate-points">
          <Checkbox
            id={`${id}-points`}
            checked={slide?.pointByPoint ?? false}
            onCheckedChange={(checked) => onPointByPoint(checked === true)}
          />
          <Label htmlFor={`${id}-points`}>Show the text one point at a time</Label>
        </div>
        <Order editing={editing} points={points} change={change} />
      </PopoverContent>
    </Popover>
  );
}
