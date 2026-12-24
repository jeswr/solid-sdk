// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button } from "@jeswr/suite-ui";
import { useState } from "react";
import { dateLocale } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import { nameOf, parentOf } from "../lib/files/paths";
import { savedFile, unpin } from "../state/pins";
import { type DriveScope, useSavedItems } from "../state/saved-items";

/** Standalone to allow a cold start without live Drive discovery or a listing. */
export function OfflineItems({ scope }: { scope: DriveScope }) {
  const { pins } = useSavedItems(scope);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<{ url: string; text: string }>();
  const read = async (url: string, download: boolean) => {
    setMessage("");
    setPreview(undefined);
    try {
      const blob = await savedFile(scope, url);
      if (download) await saveBlob(blob, nameOf(url), blob.type);
      else if (blob.type.startsWith("text/") || /\.(txt|md|csv|ttl|json)$/i.test(url)) {
        const text = await blob.slice(0, 65536).text();
        if (scope.active?.() !== false)
          setPreview({ url, text: blob.size > 65536 ? `${text}…` : text });
      } else setMessage("Download this saved copy to open it on your device.");
    } catch {
      setMessage("This copy is unavailable. Reconnect and save it again.");
    }
  };
  const entry = (url: string, items: string[], depth = 0): React.ReactNode => {
    if (depth > 8) return null;
    const folder = url.endsWith("/");
    const children = folder ? items.filter((child) => parentOf(child) === url) : [];
    return (
      <li key={url} style={{ overflowWrap: "anywhere" }}>
        {folder ? (
          <details>
            <summary>{nameOf(url)}</summary>
            {children.length ? (
              <ul>{children.map((child) => entry(child, items, depth + 1))}</ul>
            ) : (
              <p>No saved items in this folder.</p>
            )}
          </details>
        ) : (
          <>
            <Button variant="ghost" onClick={() => void read(url, false)}>
              {nameOf(url)}
            </Button>
            <Button
              variant="outline"
              aria-label={`Download saved copy of ${nameOf(url)}`}
              onClick={() => void read(url, true)}
            >
              Download
            </Button>
            {preview?.url === url && <pre style={{ whiteSpace: "pre-wrap" }}>{preview.text}</pre>}
          </>
        )}
      </li>
    );
  };
  return (
    <section aria-label="Available offline">
      <h2>Available offline</h2>
      <p>
        {pins.length
          ? "These read-only Drive copies may be out of date. They stay here when you clear other saved copies."
          : "Choose Make available offline in Drive to save a file or folder here."}
      </p>
      {pins.map((pin) => (
        <div key={pin.url}>
          <ul>{entry(pin.url, pin.items)}</ul>
          <p>
            Saved {new Date(pin.saved).toLocaleString(dateLocale())}
            {pin.partial ? " · Some items couldn't be saved." : ""}
          </p>
          <Button
            variant="outline"
            // The name starts with the visible text, so speech users can say what they see.
            aria-label={`Remove from offline: ${nameOf(pin.url)}`}
            onClick={() => {
              setPreview(undefined);
              void unpin(scope, pin.url).then(
                () => setMessage("Removed from offline"),
                () => setMessage("Couldn't remove all copies. Try signing out."),
              );
            }}
          >
            Remove from offline
          </Button>
        </div>
      ))}
      <p role="status">{message}</p>
    </section>
  );
}
