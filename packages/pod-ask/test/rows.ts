// AUTHORED-BY Claude Opus 5.6
/** Items in a few words, and questions with what their answers have in them. */
import { expect, it } from "vitest";
import { answerQuestion, type PodItem } from "../src/index.js";
import { make, options } from "./pod.js";

export type Row = readonly [question: string, ...parts: string[]];
/** It is 18:30 on Wednesday 23 December 2026, and the owner is Alice Moreau. */
export const answer = (question: string, items: readonly PodItem[], after?: string) =>
  answerQuestion(question, items, { ...options, ...(after ? { after } : {}) });
export const check = (text: string, parts: readonly string[]) => {
  for (const part of parts)
    if (part.startsWith("!")) expect(text).not.toContain(part.slice(1));
    else expect(text).toContain(part);
};
export const holds = (rows: readonly Row[], items: readonly PodItem[]) =>
  it.each(rows)("%s", (question, ...parts) => {
    const { text, unchecked, sources } = answer(question, items);
    check(text, parts);
    expect(unchecked).toBeUndefined();
    for (const source of sources) expect(items).toContain(source);
  });
/** Questions that lean on the one before them. */
export const follows = (
  rows: readonly (readonly [before: string, question: string, ...parts: string[]])[],
  items: readonly PodItem[],
) =>
  it.each(rows)("%s | %s", (before, question, ...parts) => {
    check(answer(question, items, before).text, parts);
  });
export const event = (title: string, start: string, end: string, more: Partial<PodItem> = {}) =>
  make("event", title, { start, end, ...more });
export const task = (title: string, more: Partial<PodItem> = {}) =>
  make("task", title, { done: false, ...more });
export const pay = (title: string, date: string, value: number, more: Partial<PodItem> = {}) =>
  make("transaction", title, { date, amount: { value, currency: "GBP" }, ...more });
export const fact = (label: string, value: string) => ({ label, value });
export const contact = (name: string, text = "", label = "") =>
  make("contact", name, { text, ...(label ? { facts: [fact("label", label)] } : {}) });
export const from = (
  kind: "email" | "chat",
  sender: string,
  title: string,
  date: string,
  text: string,
) => make(kind, title, { from: sender, date, text });
