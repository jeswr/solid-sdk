// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Camera, ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { eventPicture } from "./event-picture";

/** A picture from this device, shown across the top of the event and kept inside it. */
export function PictureField({
  value,
  shared = false,
  onChange,
  onBusy,
}: {
  value: string | undefined;
  /** Guests can open the event, so a new picture is theirs to see as soon as it is saved. */
  shared?: boolean;
  onChange(value: string | undefined): void;
  /** While a picture is being made ready, saving would leave it out. */
  onBusy(busy: boolean): void;
}) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const [chosen, setChosen] = useState(false);
  const latest = useRef(0);
  const camera = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  async function choose(file: File) {
    const mine = ++latest.current;
    setState({ busy: true });
    onBusy(true);
    try {
      const picture = await eventPicture(file);
      if (latest.current !== mine) return;
      onChange(picture);
      setChosen(true);
      setState({});
    } catch (reason) {
      if (latest.current === mine) setState({ error: (reason as Error).message });
    } finally {
      if (latest.current === mine) onBusy(false);
    }
  }
  return (
    <div className="ev-picture">
      {value && (
        // biome-ignore lint/performance/noImgElement: a data URL has nothing for Next to optimise
        <img className="ev-cover-image" src={value} alt="Chosen for this event" />
      )}
      {(["file", "camera"] as const).map((from) => (
        <input
          key={from}
          ref={from === "file" ? input : camera}
          type="file"
          accept="image/*"
          capture={from === "camera" ? "environment" : undefined}
          aria-label={from === "file" ? "Picture" : "Photo from the camera"}
          hidden
          onChange={(event) => {
            // Its own change event has done its work here: a picture that can't be used changes
            // nothing in the form.
            event.stopPropagation();
            const file = event.target.files?.[0];
            // The same picture can be chosen again after it is removed.
            event.target.value = "";
            if (file) void choose(file);
          }}
        />
      ))}
      <div className="ev-picture-buttons">
        <Button
          ref={button}
          type="button"
          variant="outline"
          size="sm"
          disabled={state.busy}
          onClick={() => input.current?.click()}
        >
          <ImagePlus size={16} aria-hidden="true" />
          {state.busy ? "Adding picture…" : value ? "Change picture" : "Add a picture"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ev-camera"
          disabled={state.busy}
          onClick={() => camera.current?.click()}
        >
          <Camera size={16} aria-hidden="true" />
          Take a photo
        </Button>
        {value && !state.busy && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setChosen(false);
              setState({});
              onChange(undefined);
              button.current?.focus();
            }}
          >
            Remove picture
          </Button>
        )}
      </div>
      {shared && value && chosen && (
        <p className="ev-muted" role="status">
          Your guests will see this picture once you save.
        </p>
      )}
      {state.error && (
        <p role="alert" className="ev-error">
          {state.error}
        </p>
      )}
    </div>
  );
}
