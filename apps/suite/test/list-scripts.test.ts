// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { expect, it, vi } from "vitest";

// Record what the real module graph opens, including code imported for side effects.
const editors = vi.hoisted(() => new Set<string>());
const welcome = vi.hoisted(() => new Set<string>());
vi.mock("../src/welcome/walkthrough", async (original) => {
  welcome.add("guide");
  return original();
});
vi.mock("../src/welcome/welcome-page", async (original) => {
  welcome.add("welcome");
  return original();
});
vi.mock("@tiptap/react", async (original) => {
  editors.add("rich text");
  return original();
});
vi.mock("@jeswr/suite-sdk/chips/tiptap", async (original) => {
  editors.add("editor mentions");
  return original();
});
vi.mock("../src/apps/notes/components/note-dialog", async (original) => {
  editors.add("note");
  return original();
});
vi.mock("../src/apps/notes/components/recording-in-note", async (original) => {
  editors.add("in-note recording");
  return original();
});
vi.mock("../src/apps/notes/components/shared-note", async (original) => {
  editors.add("shared note");
  return original();
});

// Import the two views separately so the test pinpoints which one asked for an editor.
await import("../src/apps/tasks/components/detail/description");
const task = [...editors];
await import("../src/apps/notes/components/notes-app");
const notes = [...editors];
await import("../src/shell/suite-shell");
it("leaves the welcome page and guide out of the ordinary app shell", () => {
  expect([...welcome]).toEqual([]);
});
it("keeps the rich editor out of task descriptions and plain mentions", () => {
  expect(task).toEqual([]);
});
it("keeps the note editors out of the list until a note opens", () => {
  expect(notes).toEqual([]);
});
