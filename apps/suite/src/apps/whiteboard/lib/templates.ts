// AUTHORED-BY Claude Opus 5.6
import {
  arrow,
  attachArrow,
  createElement,
  emptyScene,
  followArrows,
  type Scene,
  type SceneElement,
  setLabel,
  settleFrames,
  shapeArrow,
} from "@jeswr/excalidraw-scene";
import { applyText } from "../state/history";
import { NOTE_DATA } from "../state/style";
import { FILLS, INK, NOTE_FILL, WHITE } from "./palette";
import { measureRow } from "./text-metrics";

const fill = (name: (typeof FILLS)[number]["name"]): string =>
  (FILLS.find((colour) => colour.name === name) as { hex: string }).hex;
/** Builds a board a part at a time. Shapes get their own ids each time a template is used. */
class Sheet {
  scene: Scene = { ...emptyScene(), appState: { viewBackgroundColor: WHITE } };
  private put(e: SceneElement): string {
    this.scene = { ...this.scene, elements: [...this.scene.elements, e] };
    return e.id;
  }
  section(name: string, x: number, y: number, width: number, height: number) {
    this.put(createElement("frame", x, y, width, height, { name }));
  }
  words(x: number, y: number, value: string, fontSize: number) {
    const id = createElement("text", 0, 0).id;
    this.scene = applyText(this.scene, { id, point: [x, y], value, style: { fontSize } });
  }
  shape(
    type: "rectangle" | "diamond" | "ellipse",
    [x, y, width, height]: readonly [number, number, number, number],
    label: string,
    style: Partial<SceneElement> = {},
  ): string {
    const id = this.put(createElement(type, x, y, width, height, style));
    this.scene = setLabel(this.scene, id, label, {
      measure: measureRow,
      style: { strokeColor: INK, fontSize: 20 },
    });
    return id;
  }
  note(x: number, y: number, label: string, colour = NOTE_FILL) {
    this.shape("rectangle", [x, y, 160, 160], label, {
      backgroundColor: colour,
      strokeColor: "transparent",
      customData: NOTE_DATA,
    });
  }
  join(from: string, to: string, label = "") {
    const line = arrow(0, 0, [
      [0, 0],
      [1, 1],
    ]);
    this.put(line);
    this.scene = attachArrow(this.scene, line.id, "startBinding", from);
    this.scene = attachArrow(this.scene, line.id, "endBinding", to);
    this.scene = followArrows(shapeArrow(this.scene, [line.id], "elbow"), [line.id]);
    this.scene = setLabel(this.scene, line.id, label, { measure: measureRow });
  }
  done(): Scene {
    return settleFrames(
      this.scene,
      this.scene.elements.map((e) => e.id),
    );
  }
}
/** Columns with a heading and a first note in each. */
function columns(all: readonly (readonly [string, string, string])[], width: number, notes = 1) {
  const sheet = new Sheet();
  for (const [i, [name, hint, colour]] of all.entries()) {
    const x = i * (width + 40);
    sheet.section(name, x, 0, width, 560);
    sheet.words(x + 24, 20, name, 28);
    for (let n = 0; n < notes; n++) sheet.note(x + 24 + n * 180, 90, n ? "" : hint, colour);
  }
  return sheet.done();
}
export interface Template {
  id: string;
  /** Also the board's name when a person gives none. */
  name: string;
  about: string;
  scene: () => Scene;
}
const blank = () => new Sheet().scene;
export const TEMPLATES: readonly Template[] = [
  { id: "blank", name: "Blank", about: "An empty board", scene: blank },
  {
    id: "flowchart",
    name: "Flowchart",
    about: "Steps joined by arrows",
    scene: () => {
      const sheet = new Sheet();
      const start = sheet.shape("rectangle", [0, 0, 180, 80], "Start", {
        backgroundColor: fill("Green"),
        roundness: { type: 3 },
      });
      const step = sheet.shape("rectangle", [0, 160, 180, 80], "First step");
      const choice = sheet.shape("diamond", [-20, 320, 220, 140], "Ready?", {
        backgroundColor: fill("Yellow"),
      });
      const again = sheet.shape("rectangle", [320, 350, 180, 80], "Fix it");
      const end = sheet.shape("rectangle", [0, 540, 180, 80], "Done", {
        backgroundColor: fill("Blue"),
        roundness: { type: 3 },
      });
      sheet.join(start, step);
      sheet.join(step, choice);
      sheet.join(choice, end, "Yes");
      sheet.join(choice, again, "No");
      sheet.join(again, step);
      return sheet.done();
    },
  },
  {
    id: "retro",
    name: "Retro",
    about: "What went well, what didn’t, what next",
    scene: () =>
      columns(
        [
          ["Went well", "Something to keep", fill("Green")],
          ["Could be better", "Something that got in the way", fill("Red")],
          ["Try next", "One thing to change", fill("Blue")],
        ],
        400,
        2,
      ),
  },
  {
    id: "plan",
    name: "Plan",
    about: "Now, next and later",
    scene: () =>
      columns(
        [
          ["Now", "Being worked on", NOTE_FILL],
          ["Next", "Up after that", fill("Blue")],
          ["Later", "Not yet", fill("Grey")],
        ],
        400,
        2,
      ),
  },
  {
    id: "week",
    name: "Week",
    about: "A column for each day",
    scene: () =>
      columns(
        ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Weekend"].map(
          (day) => [day, "", NOTE_FILL] as const,
        ),
        208,
      ),
  },
];
