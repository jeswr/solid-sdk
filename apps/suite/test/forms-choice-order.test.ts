// AUTHORED-BY GPT-6.3 Astra
import { formToShapes } from "@jeswr/shacl-forms";
import { describe, expect, it } from "vitest";
import { formFor, toValues } from "../src/apps/forms/lib/answers";
import { addExtras } from "../src/apps/forms/lib/data/extras";
import {
  changeType,
  type FieldDescriptor,
  type FormModel,
  formFrom,
  inAnswerOrder,
  literal,
  OTHER,
  offered,
  shapeOf,
  withRight,
} from "../src/apps/forms/lib/questions";
import { score } from "../src/apps/forms/lib/quiz";
import { buildForm, templates } from "../src/apps/forms/lib/templates";

const shape = "https://storage.example/forms/colours.ttl#form";
const colours = ["Red", "Blue", "Green", "Yellow"];
const choices = { options: colours.map(literal), shuffle: true as const };
const saved = (form: FormModel) => {
  const graph = formToShapes(shapeOf(form));
  addExtras(graph, form);
  return formFrom(graph, form.shape);
};

describe("choice order", () => {
  it("keeps the author's order and the setting on menus, lists and grids", () => {
    const form = buildForm(shape, { label: "Colour" }, [
      ["choice", "Pick one", choices],
      ["choices", "Choose", { ...choices, other: true }],
      ["grid", "Rate each", choices],
      ["choice", "Keep in order", { options: colours.map(literal) }],
      ["text", "Why?"],
    ]);
    const again = saved(form);
    expect(again.fields.map(({ shuffle }) => shuffle)).toEqual([
      true,
      true,
      true,
      undefined,
      undefined,
    ]);
    expect(again.fields[1]?.other).toBe(true);
    for (const field of again.fields.slice(0, 4))
      expect(field.options?.map(({ value }) => value)).toEqual(colours);
    expect(shapeOf(form).fields.every((field) => !("shuffle" in field))).toBe(true);
    const one = again.fields[0] as FieldDescriptor;
    expect(changeType(one, "choices").shuffle).toBe(true);
    expect(changeType(one, "text").shuffle).toBeUndefined();
    expect(inAnswerOrder(again.fields[3] as FieldDescriptor, "a")).toBe(again.fields[3]);
    const { options: _options, ...withoutChoices } = one;
    const { shuffle: _shuffle, ...fixed } = one;
    expect(inAnswerOrder(withoutChoices, "a").options).toBeUndefined();
    expect(saved({ ...form, fields: [fixed] }).fields[0]?.shuffle).toBeUndefined();
  });

  it("varies the order by answer and question and always leaves Other last", () => {
    const question = buildForm(
      shape,
      { label: "Colour" },
      [["choices", "Pick", { ...choices, other: true }]],
      () => "one",
    ).fields[0] as FieldDescriptor;
    const orders = new Set<string>();
    let different = false;
    for (let i = 0; i < 100; i++) {
      const order = offered(inAnswerOrder(question, String(i))).map(({ value }) => value);
      expect(order).toEqual(
        offered(inAnswerOrder({ ...question }, String(i))).map(({ value }) => value),
      );
      expect(order.at(-1)).toBe(OTHER);
      expect([...order.slice(0, -1)].sort()).toEqual([...colours].sort());
      orders.add(order.join());
      const next = inAnswerOrder({ ...question, path: `${question.path}2` }, String(i));
      if (order[0] !== offered(next)[0]?.value) different = true;
    }
    expect(orders.size).toBeGreaterThan(15);
    expect(different).toBe(true);
    expect(offered(question).map(({ value }) => value)).toEqual([...colours, OTHER]);
  });

  it("keeps answer keys and section conditions attached to their choices", () => {
    const event = templates.find(({ id }) => id === "rsvp")?.build(shape) as FormModel;
    const first = event.fields[0] as FieldDescriptor;
    const question = withRight({ ...first, shuffle: true, marks: 2 }, ["Yes"]);
    const form = saved({
      ...event,
      quiz: { shown: true },
      fields: [question, ...event.fields.slice(1)],
    });
    const choice = form.fields[0] as FieldDescriptor;
    const visible = inAnswerOrder(choice, "one");
    expect(visible.options?.find(({ value }) => value === "Yes")?.right).toBe(true);
    const yes = { [choice.key]: "Yes" };
    expect(formFor(form, yes).fields.length).toBeGreaterThan(
      formFor(form, { [choice.key]: "No" }).fields.length,
    );
    expect(score(form, toValues(form, yes))?.got).toBe(2);
    expect(score(form, toValues(form, { [choice.key]: "No" }))?.got).toBe(0);
  });
});
