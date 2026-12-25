// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Input, Label } from "@jeswr/suite-ui";
import { Image as Picture, ScanLine, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { nativeTarget } from "@/components/native-offline-notice";
import {
  CODE_KINDS,
  CODE_RULES,
  type CodeKind,
  codeOfNumber,
  codeProblem,
  formatCode,
  parseCode,
  plainNumber,
} from "../lib/card-code";
import { type Found, readCode } from "../lib/code-engine";
import { pixelsOfPhoto } from "../lib/code-picture";
import { CodeScanner } from "./code-scanner";
import { CodeSymbol } from "./code-symbol";

/** The phone app takes a photo with the phone's own camera screen, which needs no permission. */
const liveCamera = () =>
  !nativeTarget() && typeof navigator.mediaDevices?.getUserMedia === "function";
const NOTHING =
  "No code was found in that picture. Try one where the whole code is sharp, flat and fills most of the picture.";
const INEXACT =
  "Wallet can't copy this code exactly, so it wasn't added. Attach a photo or the PDF below instead.";

/** The code printed on a card: scanned, read from a photo, or set by hand. */
export function CodeField({
  code,
  setCode,
  onFound,
  number,
  setNumber,
  fromNumber,
  hidden,
  onReading,
}: {
  /** As stored; empty for none. */
  code: string;
  setCode: (code: string) => void;
  /** Told of a code that was read. True when it filled in more of the card. */
  onFound: (code: string) => boolean;
  /** The card's number, filled in from the code while it is empty. */
  number: string;
  setNumber: (number: string) => void;
  /** Without a code, the number is shown as a Code 128 barcode. */
  fromNumber: boolean;
  /** Something else is shown in the form's place. The camera must not run out of sight. */
  hidden: boolean;
  /** Told while a photo is being looked through, so the card isn't saved without its code. */
  onReading: (reading: boolean) => void;
}) {
  const prefix = useId();
  const parsed = parseCode(code);
  // A valid check digit is a suggestion, never a reason to replace a printed or scanned code.
  const ean = fromNumber && !code ? parseCode(codeOfNumber("ean", number)) : undefined;
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const result = useRef<HTMLFieldSetElement>(null);
  // A photo takes a while to look through, and the card can be typed in meanwhile.
  const latest = useRef({ number, onFound });
  latest.current = { number, onFound };
  const photoRead = useRef(0);
  /** A later edit wins even if the code reader has already started working. */
  function editCode(value: string) {
    if (busy) {
      ++photoRead.current;
      setBusy(false);
      setSaid("Kept your change. Stopped reading the photo.");
    }
    setCode(value);
  }
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (hidden) setCamera(false);
  }, [hidden]);
  useEffect(() => {
    onReading(busy);
    return () => onReading(false);
  }, [busy, onReading]);
  /** The button just used is gone, so the keyboard carries on from here. */
  const refocus = () => requestAnimationFrame(() => result.current?.focus());
  function take(found: Found) {
    setCamera(false);
    refocus();
    if (found.state !== "found") return setProblem(found.state === "none" ? NOTHING : INEXACT);
    const next = parseCode(found.code);
    if (!next) return;
    setProblem("");
    setCode(found.code);
    const plain = plainNumber(next);
    const fills = !latest.current.number.trim() && !!plain;
    if (fills) setNumber(plain);
    const more = latest.current.onFound(found.code);
    setSaid(
      `${CODE_RULES[next.kind].label} added${more ? ", and what it says filled in below" : fills ? ", and the number filled in" : ""}.`,
    );
  }
  async function fromPhoto(photo: File | undefined) {
    if (!photo || busy) return;
    const read = ++photoRead.current;
    const current = () => live.current && read === photoRead.current;
    setProblem("");
    setSaid("");
    setBusy(true);
    try {
      const pixels = await pixelsOfPhoto(photo).catch(() => {
        throw new Error("This picture couldn't be opened. Try a JPEG or PNG.");
      });
      if (!current()) return;
      const found = await readCode(pixels, true).catch(() => {
        throw new Error("The code reader didn't load. Check your connection and try again.");
      });
      if (current()) take(found);
    } catch (error) {
      if (current()) setProblem((error as Error).message);
    } finally {
      if (current()) setBusy(false);
    }
  }
  function remove() {
    editCode("");
    setProblem("");
    setSaid("Code removed.");
    refocus();
  }
  const kindPicker = (
    <div>
      <Label htmlFor={`${prefix}-kind`}>Kind of code</Label>
      <select
        id={`${prefix}-kind`}
        value={parsed?.kind ?? ""}
        onChange={(event) => {
          const kind = event.target.value as CodeKind;
          setProblem("");
          setSaid("");
          editCode(
            parsed ? formatCode({ kind, content: parsed.content }) : codeOfNumber(kind, number),
          );
          // The list moves out of its fold, so the keyboard carries on from here.
          if (!parsed) refocus();
        }}
      >
        {!parsed && (
          <option value="" disabled>
            {code ? "Not known" : "Choose it yourself"}
          </option>
        )}
        {CODE_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {CODE_RULES[kind].label}
          </option>
        ))}
      </select>
    </div>
  );
  const photoButton = (icon: ReactNode, text: string, capture?: "environment") => (
    <label className="wallet-file" data-busy={busy || undefined}>
      {icon} {text}
      <input
        type="file"
        accept="image/*"
        capture={capture}
        disabled={busy}
        onChange={(event) => {
          void fromPhoto(event.target.files?.[0]);
          // So the same picture can be chosen again.
          event.target.value = "";
        }}
      />
    </label>
  );
  // A text box would drop the line breaks some codes hold.
  const editable = parsed && !/\p{Cc}/u.test(parsed.content);
  return (
    <fieldset className="wallet-code-field" ref={result} tabIndex={-1}>
      <legend>Code to scan</legend>
      {camera ? (
        <CodeScanner
          found={take}
          failed={(message) => {
            setCamera(false);
            setProblem(message);
            refocus();
          }}
          cancel={() => {
            setCamera(false);
            refocus();
          }}
        />
      ) : (
        <>
          {parsed ? (
            <>
              {parsed.content.trim() && (
                <div className="wallet-code-preview">
                  <CodeSymbol code={parsed} name="" />
                </div>
              )}
              <div>
                <Label htmlFor={`${prefix}-content`}>What it holds</Label>
                <Input
                  id={`${prefix}-content`}
                  value={parsed.content}
                  readOnly={!editable}
                  autoComplete="off"
                  maxLength={3000}
                  onChange={(event) =>
                    editCode(formatCode({ kind: parsed.kind, content: event.target.value }))
                  }
                />
              </div>
            </>
          ) : (
            <p className="wallet-muted">
              {code
                ? "This card has a kind of code Wallet can't draw. Scan it again to replace it."
                : fromNumber
                  ? "Add the code on the card, so it scans just like the card. Without it, the number is shown as a Code 128 barcode."
                  : "Add the code on the ticket, so you can hold it up from here."}
            </p>
          )}
          <div className="wallet-row">
            {ean && !codeProblem(ean) && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (busy) return;
                  setProblem("");
                  setCode(formatCode(ean));
                  setSaid("EAN barcode added from the card number.");
                  refocus();
                }}
              >
                Use EAN barcode
              </Button>
            )}
            {liveCamera() ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (busy) return;
                  setProblem("");
                  setSaid("");
                  setCamera(true);
                }}
              >
                <ScanLine aria-hidden="true" /> {code ? "Scan again" : "Scan code"}
              </Button>
            ) : (
              photoButton(
                <ScanLine size={20} aria-hidden="true" />,
                code ? "Scan again" : "Scan code",
                "environment",
              )
            )}
            {photoButton(<Picture size={20} aria-hidden="true" />, "From a photo")}
            {code && (
              <Button variant="ghost" onClick={remove}>
                <X aria-hidden="true" /> Remove code
              </Button>
            )}
          </div>
          {parsed ? (
            kindPicker
          ) : (
            <details>
              <summary>Set the code by hand</summary>
              {kindPicker}
            </details>
          )}
        </>
      )}
      <p role="status" className={busy ? "wallet-muted" : "wallet-sr"}>
        {busy ? "Looking for a code…" : said}
      </p>
      {problem && <p role="alert">{problem}</p>}
    </fieldset>
  );
}
