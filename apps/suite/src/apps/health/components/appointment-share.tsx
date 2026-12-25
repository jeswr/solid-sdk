// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { Button } from "@jeswr/suite-ui";
import { Share2 } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { nativeTarget } from "@/components/native-offline-notice";
import { saveNatively } from "@/lib/native/save-file";

/** Take only the rendered, selected parts. Keep the table headings beside the numbers on a phone. */
function appointmentText(sheet: HTMLElement): string {
  const lines: string[] = [];
  for (const element of sheet.querySelectorAll("h2,h3,p,caption,tbody tr")) {
    if (element.tagName === "H3") lines.push("");
    if (element.tagName !== "TR") {
      lines.push(element.textContent.trim());
      continue;
    }
    const labels = element.closest("table")?.querySelectorAll("thead th");
    const cells = [...element.children].map((cell, index) => {
      // The note is a separate span below a name, with no intervening whitespace.
      const text = [...cell.childNodes]
        .map((node) => node.textContent)
        .join(" ")
        .trim();
      const label = labels?.[index]?.textContent;
      return label ? `${label} — ${text}` : text;
    });
    lines.push(cells.join(" · "));
  }
  return lines.join("\n");
}

const title = "Health summary";
const NATIVE_TEXT_LIMIT = 10_000;
async function sendText(text: string) {
  if (nativeTarget()) {
    const [{ share }, { sharePlugin }] = await Promise.all([
      import("@jeswr/suite-native"),
      import("@jeswr/suite-native/capacitor"),
    ]);
    return (await share({ title, text }, { native: sharePlugin })).completed;
  }
  await navigator.share({ title, text });
  return true;
}

export function AppointmentShare({ sheet }: { sheet: RefObject<HTMLElement | null> }) {
  const [status, setStatus] = useState<"ready" | "busy" | "closed" | "cancelled" | "failed">(
    "ready",
  );
  const [fileOption, setFileOption] = useState(false);
  const active = useRef(false);
  // Someone can trim the preview or uncheck a section while the offer is
  // open. As soon as the preview fits in a message, avoid a temporary file.
  useLayoutEffect(() => {
    if (
      fileOption &&
      !active.current &&
      sheet.current &&
      appointmentText(sheet.current).length <= NATIVE_TEXT_LIMIT
    ) {
      setFileOption(false);
      setStatus("ready");
    }
  });
  if (!nativeTarget() && typeof navigator.share !== "function") return null;
  async function open() {
    const preview = sheet.current;
    if (!preview || active.current) return;
    const text = appointmentText(preview);
    const tooLong = nativeTarget() && text.length > NATIVE_TEXT_LIMIT;
    if (tooLong && !fileOption) {
      setFileOption(true);
      setStatus("ready");
      return;
    }
    active.current = true;
    setStatus("busy");
    try {
      const completed = fileOption
        ? await saveNatively(
            new Blob([text], { type: "text/plain" }),
            "Health summary.txt",
            "text/plain",
          )
        : await sendText(text);
      setStatus(completed ? "closed" : "cancelled");
    } catch (error) {
      setStatus(
        error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "failed",
      );
    } finally {
      active.current = false;
    }
  }
  return (
    <>
      <Button onClick={open} aria-disabled={status === "busy"} aria-describedby="hlt-share-about">
        <Share2 size={16} aria-hidden="true" />
        {fileOption ? "Share summary as a file" : "Share summary"}
      </Button>
      <p className="hlt-muted hlt-small" id="hlt-share-about" aria-live="polite">
        {fileOption
          ? "This summary is too long for a message. Sharing a text file leaves a temporary copy on this device."
          : "Share the preview below as text, including your questions. Check the recipient before sending."}
      </p>
      {fileOption && (
        <Button
          variant="outline"
          disabled={status === "busy"}
          onClick={() => {
            setFileOption(false);
            setStatus("ready");
          }}
        >
          Back to text
        </Button>
      )}
      {status === "failed" ? (
        <p role="alert">Couldn’t open the share sheet. Your summary is still here. Try again.</p>
      ) : (
        status !== "ready" && (
          <p role="status">
            {status === "busy"
              ? "Opening share sheet…"
              : status === "cancelled"
                ? "Sharing cancelled."
                : "Share sheet closed."}
          </p>
        )
      )}
    </>
  );
}
