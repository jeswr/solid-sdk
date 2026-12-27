// AUTHORED-BY GPT-6.3 Astra
"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { ChartColumn, ClipboardPaste, FolderOpen } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import { turnedAway } from "../lib/access-error";
import { PICTURE_LIMIT, PICTURE_TYPES, pictureFiles, pictureProblem } from "../lib/picture-files";

const noPicture = "Copy the chart as a picture in Sheets, then paste it here.";
/** A snapshot travels with the presentation. Only the picture chosen here goes to storage. */
export function ChartDialog({
  onAdd,
  onClose,
}: {
  onAdd: (file: File, alt: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [source, setSource] = useState<string>();
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [description, setDescription] = useState("");
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const unsaved = !!file || !!description.trim();
  const discard = useDiscardQuestion(unsaved, "Discard this chart?", onClose);
  useEffect(() => warnBeforeLeaving(() => unsaved), [unsaved]);

  useEffect(() => {
    if (!file) return;
    let open = true;
    let preview: string | undefined;
    imageBlobUrl(file)
      .then((address) => {
        if (open) {
          preview = address;
          setSource(address);
        } else URL.revokeObjectURL(address);
      })
      .catch(() => {
        if (open) {
          setFile(undefined);
          setProblem("Choose a picture that can be opened here.");
        }
      });
    return () => {
      open = false;
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [file]);

  const choose = (next?: File) => {
    if (!next) {
      setProblem(noPicture);
      return;
    }
    const error = pictureProblem(next);
    setProblem(error);
    if (file === next && !error) return;
    // A rejected replacement must not leave the previous picture ready to submit.
    setReady(false);
    setSource(undefined);
    setFile(error ? undefined : next);
  };
  const paste = async () => {
    setReading(true);
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => PICTURE_TYPES.includes(t));
        if (!type) continue;
        const blob = await item.getType(type);
        choose(new File([blob], `chart.${type.slice(6)}`, { type }));
        return;
      }
      setProblem(noPicture);
    } catch {
      setProblem("Paste the picture with your keyboard, or choose a downloaded picture.");
    } finally {
      setReading(false);
    }
  };
  const submit = async () => {
    if (!ready || !file || adding || reading) return;
    setAdding(true);
    setProblem(undefined);
    const failed = "The chart couldn’t be added. Check your connection and try again.";
    try {
      if (await onAdd(file, description.trim())) onClose();
      else setProblem(failed);
    } catch (error) {
      setProblem(
        turnedAway(error)
          ? "You don’t have permission to upload pictures here. Check access and try again."
          : failed,
      );
    } finally {
      setAdding(false);
    }
  };
  const busy = adding || reading;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !adding) discard.close();
      }}
    >
      <DialogContent
        onPaste={(event) => {
          const picture = pictureFiles(event.clipboardData)[0];
          if (!picture && event.target instanceof HTMLInputElement) return;
          event.preventDefault();
          if (!busy) choose(picture);
        }}
      >
        <form
          className="sld-rename sld-chart"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Chart from Sheets</DialogTitle>
            <DialogDescription>
              In Sheets, open the chart menu and choose Copy as picture or Download as picture. This
              copy stays the same when the figures change.
            </DialogDescription>
          </DialogHeader>
          <div className="sld-chart-preview">
            {source ? (
              // biome-ignore lint/performance/noImgElement: a temporary preview of a local picture
              <img
                src={source}
                alt="Chart preview"
                onLoad={() => setReady(true)}
                onError={() => {
                  setReady(false);
                  setFile(undefined);
                  setSource(undefined);
                  setProblem("The picture couldn’t be opened. Try downloading the chart again.");
                }}
              />
            ) : (
              <>
                <ChartColumn size={32} aria-hidden="true" />
                <span>Paste or choose a picture</span>
              </>
            )}
          </div>
          <div className="sld-chart-inputs">
            {typeof navigator.clipboard?.read === "function" && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => void paste()}>
                <ClipboardPaste aria-hidden="true" size={16} />
                {reading ? "Pasting…" : "Paste chart"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => chooseFiles(input.current, { maxBytes: PICTURE_LIMIT })}
            >
              <FolderOpen aria-hidden="true" size={16} />
              Choose picture
            </Button>
            <input
              hidden
              ref={input}
              type="file"
              accept={PICTURE_TYPES.join(",")}
              aria-label="Chart picture"
              onChange={(event) => {
                const [picture] = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                if (picture) choose(picture);
              }}
            />
          </div>
          <Label htmlFor={id}>Chart description</Label>
          <Input
            id={id}
            value={description}
            disabled={adding}
            onChange={(event) => setDescription(event.currentTarget.value)}
            aria-describedby={`${id}-help`}
          />
          <p id={`${id}-help`} className="sld-crop-note">
            Describe the main finding for people who can’t see the chart.
          </p>
          {problem && <p role="alert">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={discard.close} disabled={adding}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {adding ? "Adding…" : "Add chart"}
            </Button>
          </DialogFooter>
        </form>
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
