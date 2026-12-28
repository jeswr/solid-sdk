// AUTHORED-BY Claude Opus 5.6
/**
 * Ask for files, pictures or links from this device, Drive or Photos. This part is small: the
 * dialog, Drive and Photos are loaded when someone opens it.
 */
import type { DocumentApp } from "@/apps/drive/lib/client/client";

/** An item chosen for its address, where no copy is made. */
export interface PickedLink {
  readonly url: string;
  readonly title: string;
  readonly kind: "file" | "photo" | "document";
  /** Its media type, when known. */
  readonly type?: string;
  /** The app that opens it, for a document. */
  readonly app?: DocumentApp;
}

interface PickOptions {
  /** What may be chosen, as in the `accept` of a file input. Empty allows everything. */
  readonly accept?: string;
  readonly multiple?: boolean;
}
export interface FilesRequest extends PickOptions {
  readonly give: "files";
  /** The largest file the caller can take, in bytes. */
  readonly maxBytes?: number;
  /** Opens this device's own file window. It runs inside the click, as browsers require. */
  readonly onDevice?: () => void;
  readonly onPick: (files: File[]) => void;
}
export interface LinksRequest extends PickOptions {
  readonly give: "links";
  readonly onPick: (links: PickedLink[]) => void;
}
export type PickRequest = FilesRequest | LinksRequest;

type Host = (request: PickRequest) => void;
let host: Host | undefined;

/** The shell calls this where the picker can open. Returns the release. */
export function setPickerHost(open: Host): () => void {
  host = open;
  return () => {
    if (host === open) host = undefined;
  };
}

/** Opens the picker. False where there is none, as on a page without a signed-in account. */
export function openPicker(request: PickRequest): boolean {
  host?.(request);
  return host !== undefined;
}

/**
 * Use this instead of `input.click()`. It offers Drive and Photos beside this device, for what the
 * file input accepts, and hands the chosen files to the input's own change handler.
 */
export function chooseFiles(
  input: HTMLInputElement | null,
  { maxBytes }: { maxBytes?: number } = {},
): void {
  if (!input) return;
  const onDevice = () => input.click();
  const opened = openPicker({
    give: "files",
    accept: input.accept,
    multiple: input.multiple,
    ...(maxBytes === undefined ? {} : { maxBytes }),
    onDevice,
    onPick(files) {
      const chosen = new DataTransfer();
      for (const file of files) chosen.items.add(file);
      input.files = chosen.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
  });
  if (!opened) onDevice();
}
