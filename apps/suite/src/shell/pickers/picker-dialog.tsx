// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  formatBytes,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@jeswr/suite-ui";
import { HardDrive, Images, MonitorUp } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { DriveProvider, useDrive } from "@/apps/drive/state/drive-context";
import { useDateFormat } from "@/lib/use-date-format";
import { useOnline } from "../lib/use-online";
import {
  type Choice,
  ChoiceError,
  DEFAULT_LIMIT,
  linkOf,
  onlyPictures,
  readChoice,
  takesOffice,
  takesPhotos,
} from "./choices";
import { DrivePane } from "./drive-pane";
import { moveFocus } from "./list-keys";
import { PhotosPane } from "./photos-pane";
import styles from "./picker.module.css";
import type { PickerDialogProps } from "./picker-host";

type Place = "drive" | "photos";

export function PickerDialog({ request, session, onClosed }: PickerDialogProps) {
  const [open, setOpen] = useState(true);
  /** What to do once the dialog has gone: the caller may open something of its own. */
  const after = useRef<(() => void) | undefined>(undefined);
  const [before] = useState(() => document.activeElement);
  const close = (then?: () => void) => {
    after.current = then;
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        className={styles.dialog}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (before instanceof HTMLElement && before.isConnected) before.focus();
          onClosed();
          if (after.current) setTimeout(after.current);
        }}
      >
        <DriveProvider session={session} provision={false}>
          <Picker request={request} close={close} />
        </DriveProvider>
      </DialogContent>
    </Dialog>
  );
}

function Picker({
  request,
  close,
}: Pick<PickerDialogProps, "request"> & { close: (then?: () => void) => void }) {
  const t = useT();
  const { locale } = useDateFormat();
  const { client, session } = useDrive();
  // The demo keeps its pod in this browser, so it needs no connection.
  const offline = !useOnline() && session.mode !== "demo";
  const { accept = "", multiple = false } = request;
  const files = request.give === "files";
  const limit = files ? (request.maxBytes ?? DEFAULT_LIMIT) : Number.POSITIVE_INFINITY;
  const pictures = onlyPictures(accept);
  const [place, setPlace] = useState<Place>(pictures ? "photos" : "drive");
  /** A place stays as it was left, and is read only once someone goes there. */
  const [visited, setVisited] = useState<readonly Place[]>([place]);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [adding, setAdding] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const reading = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    reading.current = controller;
    return () => controller.abort();
  }, []);

  const add = async (choices: readonly Choice[]) => {
    if (adding !== undefined || !choices.length) return;
    if (request.give === "links") return close(() => request.onPick(choices.map(linkOf)));
    const { signal } = reading.current;
    const read: File[] = [];
    const incomplete: string[] = [];
    setProblem(undefined);
    for (const choice of choices) {
      setAdding(choice.name);
      try {
        if (choice.app) {
          const { officeFile } = await import("./office-file");
          const made = await officeFile(client, session, choice, { limit, signal });
          read.push(made.file);
          if (made.incomplete) incomplete.push(made.file.name);
        } else read.push(await readChoice(client, choice, { accept, limit, signal }));
      } catch (error) {
        if (signal.aborted) return;
        setAdding(undefined);
        const { name } = choice;
        setProblem(
          error instanceof ChoiceError
            ? error.reason === "large"
              ? t("picker.tooLarge", { name, size: formatBytes(limit, locale) })
              : t(error.reason === "open" ? "picker.openFirst" : "picker.type", { name })
            : offline
              ? t("picker.offline")
              : t("picker.failed", { name }),
        );
        return;
      }
    }
    close(() => {
      request.onPick(read);
      for (const name of incomplete) toast.warning(t("picker.incomplete", { name }));
    });
  };
  const choose = (choice: Choice) => {
    if (adding !== undefined) return;
    setProblem(undefined);
    if ((choice.size ?? 0) > limit) {
      setProblem(t("picker.tooLarge", { name: choice.name, size: formatBytes(limit, locale) }));
      return;
    }
    if (!multiple) return void add([choice]);
    setChosen((current) => {
      const next = new Map(current);
      if (!next.delete(choice.url)) next.set(choice.url, choice);
      return next;
    });
  };
  const go = (next: Place) => {
    setPlace(next);
    setVisited((current) => (current.includes(next) ? current : [...current, next]));
  };

  const names = { drive: t("apps.drive"), photos: t("apps.photos") };
  const total = [...chosen.values()].reduce((sum, { size }) => sum + (size ?? 0), 0);
  const kind = pictures ? (multiple ? "pictures" : "picture") : multiple ? "files" : "file";
  const shared = { query, accept, chosen, multiple, limit, offline, choose };
  const panes: Record<Place, ReactNode> = {
    drive: <DrivePane {...shared} documents={files ? takesOffice(accept) && "office" : true} />,
    photos: <PhotosPane {...shared} />,
  };
  const onDevice = files ? request.onDevice : undefined;
  const places: Place[] = takesPhotos(accept) ? ["drive", "photos"] : ["drive"];
  return (
    <Tabs
      value={place}
      onValueChange={(value) => go(value as Place)}
      className={styles.picker}
      aria-busy={adding !== undefined}
    >
      <DialogTitle className={styles.title}>{t("picker.title", { kind })}</DialogTitle>
      <DialogDescription className="sr-only">{t("picker.description", names)}</DialogDescription>
      <div className={styles.places}>
        {onDevice && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              // Now, while the browser still counts this as the person's own click.
              onDevice();
              close();
            }}
          >
            <MonitorUp size={16} aria-hidden="true" />
            {t("picker.device")}
          </Button>
        )}
        <TabsList>
          {places.map((item) => (
            <TabsTrigger key={item} value={item}>
              {item === "drive" ? <HardDrive aria-hidden="true" /> : <Images aria-hidden="true" />}
              {names[item]}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label={t("picker.search", { place: names[place] })}
        placeholder={t("picker.search", { place: names[place] })}
      />
      {places
        .filter((item) => visited.includes(item))
        .map((item) => (
          <TabsContent
            key={item}
            value={item}
            forceMount
            className={styles.pane as string}
            tabIndex={-1}
            onKeyDown={moveFocus}
          >
            {panes[item]}
          </TabsContent>
        ))}
      <div className={styles.foot}>
        <div className={styles.status}>
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
          <p role="status">
            {adding !== undefined
              ? t("picker.adding", { name: adding })
              : multiple && chosen.size > 0
                ? [
                    t("picker.chosen", { count: chosen.size }),
                    ...(total ? [formatBytes(total, locale)] : []),
                  ].join(" · ")
                : ""}
          </p>
        </div>
        {multiple && (
          <Button
            type="button"
            disabled={!chosen.size}
            aria-disabled={adding !== undefined}
            onClick={() => void add([...chosen.values()])}
          >
            {t("picker.add", { count: chosen.size })}
          </Button>
        )}
      </div>
    </Tabs>
  );
}
