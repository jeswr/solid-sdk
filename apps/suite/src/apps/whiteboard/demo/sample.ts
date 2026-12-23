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
import type { WhiteboardRepository } from "../lib/repository";
import { applyText } from "../state/history";

/** Fictional projects; this runs only for the demo session. */
export function sampleScenes(): { title: string; scene: Scene }[] {
  // Notes with their text inside and an arrow attached to both, as a person would draw them now.
  const card = (id: string, x: number, y: number, w: number, h: number, colour: string) =>
    rectangle(x, y, w, h, { id, backgroundColor: colour });
  const write = (scene: Scene, id: string, y: number, value: string, fontSize: number) =>
    applyText(scene, { id, point: [0, y], value, style: { fontSize } });
  let project = emptyScene();
  project.appState.viewBackgroundColor = "#ffffff";
  project.elements = [
    card("next", 0, 120, 200, 120, "#ffec99"),
    card("quay", 300, 120, 200, 120, "#a5d8ff"),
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
  garden.appState.viewBackgroundColor = "#ffffff";
  garden.elements = [
    card("flowers", 0, 80, 210, 150, "#b2f2bb"),
    card("beds", 260, 80, 210, 150, "#ffec99"),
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
