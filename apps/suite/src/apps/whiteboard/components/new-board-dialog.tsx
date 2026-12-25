// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import { Button, Dialog, DialogContent, DialogFooter, DialogTitle, Input } from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import { TEMPLATES } from "../lib/templates";

/** Names a new board and picks what it starts with. The name may wait until later. */
export function NewBoardDialog({
  onCreate,
  onClose,
}: {
  onCreate: (title: string, scene: Scene) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState(TEMPLATES[0]?.id);
  const previews = useMemo(
    () =>
      new Map(
        TEMPLATES.map(({ id, scene }) => [
          id,
          `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneToSvg(scene(), { background: true }))}`,
        ]),
      ),
    [],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>New board</DialogTitle>
        <form
          className="wb-name-form"
          onSubmit={(event) => {
            event.preventDefault();
            const template = TEMPLATES.find(({ id }) => id === chosen);
            if (!template) return;
            const own = template.id === "blank" ? "Untitled board" : template.name;
            onCreate(name.trim() || own, template.scene());
            onClose();
          }}
        >
          <label htmlFor="wb-name">Board name</label>
          <Input
            id="wb-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            placeholder="Untitled board"
            autoFocus
          />
          <fieldset className="wb-templates">
            <legend>Start with</legend>
            {TEMPLATES.map(({ id, name: title, about }) => (
              <label className="wb-template" key={id}>
                {/* biome-ignore lint/performance/noImgElement: a picture made here needs no optimiser or request. */}
                <img alt="" src={previews.get(id)} />
                <input
                  type="radio"
                  name="wb-template"
                  value={id}
                  aria-label={title}
                  checked={chosen === id}
                  onChange={() => setChosen(id)}
                />
                <span>{title}</span>
                <small>{about}</small>
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <Button type="submit">Create board</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
