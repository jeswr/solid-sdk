// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { useCallback, useState } from "react";
import { saveButtonCode } from "../lib/links";

/** A button for the browser's own bookmarks bar that sends the page being read to Bookmarks. */
export function SaveButtonDialog({ onClose }: { onClose(): void }) {
  const code = saveButtonCode(location.origin);
  const [message, setMessage] = useState("");
  // React refuses `javascript:` links. This one is ours, and takes the place of `href` below.
  const link = useCallback(
    (element: HTMLAnchorElement | null) => element?.setAttribute("href", code),
    [code],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bkm-dialog">
        <DialogHeader>
          <DialogTitle>Save from your browser</DialogTitle>
          <DialogDescription>
            Drag this button to your browser's bookmarks bar. Press it on any page to bring that
            page here with its title. Text you select first becomes a note.
          </DialogDescription>
        </DialogHeader>
        <a
          ref={link}
          href="/bookmarks"
          className="bkm-save-button"
          onClick={(event) => {
            event.preventDefault();
            setMessage("Drag the button to your bookmarks bar instead of pressing it here.");
          }}
        >
          Save to Bookmarks
        </a>
        <p className="bkm-muted">
          To add it without dragging, copy this code and make a new browser bookmark with the code
          as its address.
        </p>
        <div className="bkm-quick">
          <Input
            aria-label="Code for the button"
            readOnly
            value={code}
            onFocus={(event) => event.target.select()}
          />
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                setMessage("Copied.");
              } catch {
                setMessage("Couldn't copy. Select the code and copy it yourself.");
              }
            }}
          >
            Copy
          </Button>
        </div>
        <p role="status" className="bkm-muted">
          {message}
        </p>
      </DialogContent>
    </Dialog>
  );
}
