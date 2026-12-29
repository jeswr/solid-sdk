// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useRouteParams } from "@/lib/route-params";

/** A folder of the demo pod. */
const href = (folder: string) =>
  `/drive/f/${encodeRef(`https://alice.demo.pod/drive/${folder}/`)}/`;

/** Staged around the real folder view, at page scope, so local state detects remounts. */
export function NativeRouteProbe({ children }: { children: ReactNode }) {
  const params = useRouteParams<{ ref: string }>("/drive/f/[ref]");
  const router = useRouter();
  const [value, setValue] = useState("");
  return (
    <>
      <nav aria-label="Browser test navigation">
        <Link href={href("Work")} prefetch={false}>
          Open Work
        </Link>
        <button type="button" onClick={() => router.push(href("Photos"))}>
          Push Photos
        </button>
        <button type="button" onClick={() => router.prefetch(href("Photos"))}>
          Prefetch Photos
        </button>
      </nav>
      <label>
        Route state
        <input value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <output data-testid="route-ref">{params?.ref ?? "Loading"}</output>
      {children}
    </>
  );
}
