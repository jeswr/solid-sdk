// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Checkbox, Label, RadioGroup, RadioGroupItem } from "@jeswr/suite-ui";
import type { Inputs } from "../lib/answers";
import { cellsOf, type FieldDescriptor, offered, takesSeveral } from "../lib/questions";

/** Past this many choices a row of buttons no longer fits beside its words, even on a desktop. */
const MAX_COLUMNS = 7;

/**
 * A grid is a list of rows, each a question with the same choices. Where there is room the choices
 * stand in columns below their words; on a phone every row lists its own, so nothing scrolls
 * sideways.
 */
export function GridAnswer({
  field,
  inputs,
  change,
  id,
  labelId,
  describedBy,
  invalid,
  disabled,
  marking,
}: {
  field: FieldDescriptor;
  inputs: Inputs;
  /** The answers to some rows, by key. */
  change: (inputs: Inputs) => void;
  id: string;
  labelId: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
  /** The author may accept several alternatives even when a person chooses one. */
  marking?: boolean;
}) {
  const choices = offered(field);
  const several = marking || takesSeveral(field);
  const cells = cellsOf(field);
  const given = (key: string) => (Object.hasOwn(inputs, key) ? inputs[key] : undefined);
  const answered = cells.some(({ key }) => given(key)?.length);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the question's own text names this group
    <div
      role="group"
      id={id}
      className="fm-matrix"
      data-columns={choices.length <= MAX_COLUMNS || undefined}
      style={{ "--fm-columns": choices.length } as React.CSSProperties}
      aria-labelledby={labelId}
      aria-describedby={describedBy}
    >
      <div className="fm-matrix-head" aria-hidden="true">
        <span />
        {choices.map(({ value, label }) => (
          <span key={value}>{label}</span>
        ))}
      </div>
      {cells.map((cell, at) => {
        const name = `${id}-${at}`;
        const row = field.rows?.[at]?.label;
        const value = given(cell.key);
        const missing = invalid && field.minCount > 0 && !value?.length;
        const words = (
          <span id={name} className="fm-matrix-row">
            {row}
            {missing && <span className="fm-problem"> Not answered yet</span>}
          </span>
        );
        const label = (
          choice: { value: string; label: string },
          index: number,
          box: React.ReactNode,
        ) => (
          <Label key={choice.value} className="fm-choice" htmlFor={`${name}-${index}`}>
            {box}
            <span dir="auto">{choice.label}</span>
          </Label>
        );
        if (several) {
          const ticked = Array.isArray(value) ? value : [];
          return (
            // biome-ignore lint/a11y/useSemanticElements: named by the row's own words
            <div key={cell.key} role="group" aria-labelledby={name} className="fm-matrix-line">
              {words}
              {choices.map((choice, index) =>
                label(
                  choice,
                  index,
                  <Checkbox
                    id={`${name}-${index}`}
                    disabled={disabled}
                    checked={ticked.includes(choice.value)}
                    onCheckedChange={(on) =>
                      change({
                        [cell.key]:
                          on === true
                            ? [...ticked, choice.value]
                            : ticked.filter((one) => one !== choice.value),
                      })
                    }
                  />,
                ),
              )}
            </div>
          );
        }
        return (
          <RadioGroup
            key={cell.key}
            aria-labelledby={name}
            aria-required={field.minCount > 0}
            aria-invalid={missing}
            disabled={disabled}
            className="fm-matrix-line"
            value={typeof value === "string" ? value : ""}
            onValueChange={(next) => change({ [cell.key]: next })}
          >
            {words}
            {choices.map((choice, index) =>
              label(choice, index, <RadioGroupItem id={`${name}-${index}`} value={choice.value} />),
            )}
          </RadioGroup>
        );
      })}
      {answered && !several && !field.minCount && !disabled && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => change(Object.fromEntries(cells.map(({ key }) => [key, ""])))}
          >
            Clear answer
          </Button>
        </div>
      )}
    </div>
  );
}
