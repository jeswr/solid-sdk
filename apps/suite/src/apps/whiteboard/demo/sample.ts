// AUTHORED-BY Codex (GPT-6.1 Sol)
import {
  arrow,
  attachArrow,
  emptyScene,
  followArrows,
  rectangle,
  type Scene,
  setLabel,
} from "@jeswr/excalidraw-scene";
import { FILLS, NOTE_FILL, WHITE } from "../lib/palette";
import type { WhiteboardRepository } from "../lib/repository";
import { applyText } from "../state/history";

const fill = (name: (typeof FILLS)[number]["name"]): string =>
  (FILLS.find((colour) => colour.name === name) as { hex: string }).hex;

/** Fictional projects; this runs only for the demo session. */
export function sampleScenes(): { title: string; scene: Scene }[] {
  // Notes with their text inside and an arrow attached to both, as a person would draw them now.
  const card = (id: string, x: number, y: number, w: number, h: number, colour: string) =>
    rectangle(x, y, w, h, { id, backgroundColor: colour });
  const write = (scene: Scene, id: string, y: number, value: string, fontSize: number) =>
    applyText(scene, { id, point: [0, y], value, style: { fontSize } });
  let project = emptyScene();
  project.appState.viewBackgroundColor = WHITE;
  project.elements = [
    card("next", 0, 120, 200, 120, NOTE_FILL),
    card("quay", 300, 120, 200, 120, fill("Blue")),
    arrow(
      200,
      180,
      [
        [0, 0],
        [100, 0],
      ],
      { id: "then" },
    ),
  ];
  project = write(project, "title", 0, "Harbour Map: the first screen", 32);
  project = write(project, "credit", 55, "Northbank Studio · sketch from the first week", 18);
  project = setLabel(project, "next", "When is the\nnext ferry?", { labelId: "next-text" });
  project = setLabel(project, "quay", "Which quay\ndo I need?", { labelId: "quay-text" });
  project = attachArrow(project, "then", "startBinding", "next");
  project = followArrows(attachArrow(project, "then", "endBinding", "quay"), ["then"]);
  let garden = emptyScene();
  garden.appState.viewBackgroundColor = WHITE;
  garden.elements = [
    card("flowers", 0, 80, 210, 150, fill("Green")),
    card("beds", 260, 80, 210, 150, NOTE_FILL),
  ];
  garden = write(garden, "title", 0, "Little Lantern garden", 30);
  garden = setLabel(garden, "flowers", "Wildflower patch\nBees welcome", {
    labelId: "flowers-text",
  });
  garden = setLabel(garden, "beds", "Vegetable beds\nShare the harvest", { labelId: "beds-text" });
  return [
    { title: "Harbour Map sketch", scene: project },
    { title: "Garden beds", scene: garden },
  ];
}
const seeds = new WeakMap<object, Promise<void>>();
export function seedSamples(
  repository: WhiteboardRepository,
  seedKey: object = repository,
): Promise<void> {
  const found = seeds.get(seedKey);
  if (found) return found;
  const task = (async () => {
    if ((await repository.list()).length) return;
    for (const sample of sampleScenes()) await repository.create(sample.title, sample.scene);
  })();
  seeds.set(seedKey, task);
  void task.catch(() => seeds.delete(seedKey));
  return task;
}
