// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { eventPicture } from "./event-picture";

/** A picture from this device, shown across the top of the event and kept inside it. */
export function PictureField({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange(value: string | undefined): void;
}) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const latest = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  async function choose(file: File) {
    const mine = ++latest.current;
    setState({ busy: true });
    try {
      const picture = await eventPicture(file);
      if (latest.current !== mine) return;
      onChange(picture);
      setState({});
    } catch (reason) {
      if (latest.current === mine) setState({ error: (reason as Error).message });
    }
  }
  return (
    <div className="ev-picture">
      {value && (
        // biome-ignore lint/performance/noImgElement: a data URL has nothing for Next to optimise
        <img className="ev-cover-image" src={value} alt="Chosen for this event" />
      )}
      {/* Its own change event has done its work here: a picture that can't be used changes nothing. */}
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Picture"
        hidden
        onChange={(event) => {
          event.stopPropagation();
          const file = event.target.files?.[0];
          // The same picture can be chosen again after it is removed.
          event.target.value = "";
          if (file) void choose(file);
        }}
      />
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
        {value && !state.busy && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              latest.current++;
              setState({});
              onChange(undefined);
              button.current?.focus();
            }}
          >
            Remove picture
          </Button>
        )}
      </div>
      {state.error && (
        <p role="alert" className="ev-error">
          {state.error}
        </p>
      )}
    </div>
  );
}
