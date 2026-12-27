// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  LoadingSkeleton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  toast,
} from "@jeswr/suite-ui";
import { Image as Picture, ScanLine } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Found } from "@/apps/wallet/lib/code-engine";
import { nativeTarget } from "@/components/native-offline-notice";
import { usePodSessionState } from "@/lib/session/pod-session";
import { phoneRegion } from "../lib/form-schema";
import { count, pictureBytes } from "../lib/import-export";
import { preparePhoto } from "../lib/model/photo";
import { alreadyKnown, readScan } from "../lib/scan";
import { useAddressBook } from "../state/contacts-context";
import { encodeContactRef, homeCountry } from "../state/data";
import { handScanned, type ScannedDraft } from "../state/scanned";
import "./contact-scan.css";

const TITLE = "Scan a code";
const NOTHING =
  "No code was found in that picture. Try one where the whole code is sharp, flat and fills most of the picture.";
const INEXACT =
  "Contacts can't read what this code holds. Ask for an email or phone number instead.";
const NOT_LOADED = "The code reader didn't load. Check your connection and try again.";
/** How many people with the same details are named. */
const MAX_KNOWN = 5;

/** The Wallet's camera and code reader, fetched only once this page is open. */
async function loadReader() {
  const [scanner, engine, picture, cards] = await Promise.all([
    import("@/apps/wallet/components/code-scanner"),
    import("@/apps/wallet/lib/code-engine"),
    import("@/apps/wallet/lib/code-picture"),
    import("@/apps/wallet/lib/card-code"),
  ]);
  return { ...scanner, ...engine, ...picture, ...cards };
}
type Reader = Awaited<ReturnType<typeof loadReader>>;

/** The phone app takes a photo with the phone's own camera screen, which needs no permission. */
const liveCamera = () =>
  !nativeTarget() && typeof navigator.mediaDevices?.getUserMedia === "function";

/** Adds a person from the code on their phone, badge or business card. */
export function ContactScan() {
  const router = useRouter();
  const session = usePodSessionState();
  const state = useAddressBook();
  const [wide, setWide] = useState<boolean>();
  const [camera, setCamera] = useState<Reader>();
  const [busy, setBusy] = useState<"camera" | "photo">();
  const [problem, setProblem] = useState("");
  const [person, setPerson] = useState<ScannedDraft & { more: number }>();
  const [country] = useState(() =>
    phoneRegion(homeCountry(navigator.language), Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  const region = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    // Fetched ahead, so that the camera opens at once. A failure is told when it is needed.
    void loadReader().catch(() => {});
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const media = matchMedia("(min-width: 1024px)");
    const change = () => setWide(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  /** Someone may have left the page or signed out while a code was being read. */
  const here = () =>
    live.current && !(session.status === "ready" && session.session.active?.() === false);
  /** The button just used is gone, so the keyboard carries on from here. */
  const refocus = () => requestAnimationFrame(() => region.current?.focus());
  const fail = (message: string) => {
    setCamera(undefined);
    setProblem(message);
    refocus();
  };
  const fill = ({ more, ...draft }: ScannedDraft & { more: number }) => {
    if (session.status !== "ready" || session.session.active?.() === false) return;
    const id = handScanned(session.session, draft);
    if (more)
      toast("Only the first person was read", {
        description: `The code holds ${count(more, "other person", "other people")} too.`,
      });
    // In place of this page, so that Back doesn't return to the camera.
    router.replace(`/contacts/new?scan=${id}`);
  };
  const loading = state.status === "loading";
  const known = person && !loading ? alreadyKnown(person.data, state.data.people, country) : [];
  const fresh = person && !loading && !known.length ? person : undefined;
  const filled = useRef(false);
  // The address book may still be loading when a code is read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Someone new is the trigger.
  useEffect(() => {
    if (!fresh || filled.current) return;
    filled.current = true;
    fill(fresh);
  }, [fresh]);

  async function take(found: Found, { parseCode }: Reader) {
    if (found.state !== "found") return fail(found.state === "none" ? NOTHING : INEXACT);
    const code = parseCode(found.code);
    const scanned = readScan(code?.content ?? "", {
      origin: window.location.origin,
      region: country,
    });
    if (scanned.kind === "other") return fail(scanned.message);
    setCamera(undefined);
    const { data, more, labels = [], photo } = scanned;
    const draft: ScannedDraft = { data, labels };
    if (photo) {
      try {
        draft.picture = await preparePhoto(pictureBytes(photo));
      } catch {
        draft.unreadablePhoto = true;
      }
    }
    if (!here()) return;
    setPerson({ ...draft, more });
    refocus();
  }
  async function start(kind: "camera" | "photo", run: (reader: Reader) => unknown) {
    if (busy) return;
    setProblem("");
    setBusy(kind);
    try {
      const reader = await loadReader().catch(() => {
        throw new Error(NOT_LOADED);
      });
      if (here()) await run(reader);
    } catch (error) {
      if (here()) fail((error as Error).message);
    } finally {
      if (live.current) setBusy(undefined);
    }
  }
  const fromPhoto = (photo: File | undefined) =>
    photo &&
    start("photo", async (reader) => {
      const pixels = await reader.pixelsOfPhoto(photo).catch(() => {
        throw new Error("This picture couldn't be opened. Try a JPEG or PNG.");
      });
      const found = await reader.readCode(pixels, true).catch(() => {
        throw new Error(NOT_LOADED);
      });
      if (here()) await take(found, reader);
    });
  const photoButton = (icon: ReactNode, text: string, capture?: "environment") => (
    <label className="con-scan-photo" data-busy={busy || undefined}>
      {icon} {text}
      <input
        type="file"
        accept="image/*"
        capture={capture}
        disabled={!!busy}
        onChange={(event) => {
          void fromPhoto(event.target.files?.[0]);
          // So the same picture can be chosen again.
          event.target.value = "";
        }}
      />
    </label>
  );
  const choices = (
    <>
      <p>
        Point the camera at the code on someone's phone, badge or business card. You can check the
        details before anything is saved.
      </p>
      <div className="con-scan-choices">
        {liveCamera() ? (
          <Button
            disabled={!!busy}
            onClick={() => void start("camera", (reader) => setCamera(reader))}
          >
            <ScanLine aria-hidden="true" /> {problem ? "Scan again" : "Scan with the camera"}
          </Button>
        ) : (
          photoButton(
            <ScanLine size={20} aria-hidden="true" />,
            problem ? "Scan again" : "Take a photo",
            "environment",
          )
        )}
        {photoButton(<Picture size={20} aria-hidden="true" />, "From a photo")}
      </div>
    </>
  );
  const already = person && known.length > 0 && (
    <div className="con-scan-known">
      <h2>You may already have this person</h2>
      <ul>
        {known.slice(0, MAX_KNOWN).map(({ url, data }) => (
          <li key={url}>
            <Link
              href={`/contacts/c/${encodeContactRef(state.bookUrl, url)}`}
              prefetch={false}
              replace
            >
              {data.name || "Unnamed contact"}
            </Link>
          </li>
        ))}
      </ul>
      {known.length > MAX_KNOWN && <p>And {count(known.length - MAX_KNOWN, "other")}.</p>}
      <div className="con-scan-choices">
        <Button onClick={() => fill(person)}>Add anyway</Button>
        <Button
          variant="outline"
          onClick={() => {
            setPerson(undefined);
            refocus();
          }}
        >
          Scan another code
        </Button>
      </div>
    </div>
  );
  const status =
    busy === "photo"
      ? "Looking for a code…"
      : busy
        ? "Starting the camera…"
        : person && loading
          ? "Checking your contacts…"
          : fresh
            ? "Opening the new contact…"
            : "";
  const content = (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset is for the parts of a form.
    <div className="con-scan" role="group" aria-label={TITLE} ref={region} tabIndex={-1}>
      {camera ? (
        <camera.CodeScanner
          app="Contacts"
          found={(found) => take(found, camera)}
          failed={fail}
          cancel={() => {
            setCamera(undefined);
            refocus();
          }}
        />
      ) : (
        already || (!person && choices)
      )}
      <p role="status" className={status ? undefined : "sr-only"}>
        {status}
      </p>
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
  if (wide === undefined) return <LoadingSkeleton preset="detail" label="Loading" />;
  return wide ? (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) router.replace("/contacts");
      }}
    >
      <SheetContent
        side="right"
        className="con-form-sheet"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <SheetTitle>{TITLE}</SheetTitle>
        <SheetDescription className="sr-only">
          Add someone from the code on their phone, badge or business card.
        </SheetDescription>
        {content}
      </SheetContent>
    </Sheet>
  ) : (
    <section className="con-form-page" aria-label={TITLE}>
      <h1>{TITLE}</h1>
      {content}
    </section>
  );
}
