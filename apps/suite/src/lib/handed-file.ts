// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import { useOptionalAccounts } from "@/shell/session/accounts-context";

/** The apps that can take a file chosen on the Connect page, and the files each one reads. */
const READS = {
  contacts: /\.vcf$/i,
  calendar: /\.ics$/i,
  bookmarks: /\.html?$/i,
  mail: /\.(?:mbox|mbx|zip)$/i,
} as const;
export type FileApp = keyof typeof READS;

/** Whether this app opens the file as it is, rather than something inside or around it. */
const appReads = (app: string, name: string): app is FileApp =>
  Object.hasOwn(READS, app) && READS[app as FileApp].test(name);

/** The ending each app looks for, for a file recognised by what is in it. */
const ENDINGS: Readonly<Record<FileApp, string>> = {
  contacts: ".vcf",
  calendar: ".ics",
  bookmarks: ".html",
  mail: ".mbox",
};
/** The file as this app opens it, renamed if only its name is in the way; undefined if it can't. */
export function fileFor(app: string, file: File): { app: FileApp; file: File } | undefined {
  if (appReads(app, file.name)) return { app, file };
  // These hold something else than their app reads: an archive, or a table.
  if (!Object.hasOwn(ENDINGS, app) || /\.(?:zip|csv|tsv|txt)$/i.test(file.name)) return undefined;
  const reader = app as FileApp;
  return { app: reader, file: new File([file], file.name + ENDINGS[reader], { type: file.type }) };
}

/** Someone who comes back to the app much later isn't shown a file they have forgotten. */
const KEPT_MS = 10 * 60_000;

let handed: { app: FileApp; account: string; file: File; at: number } | undefined;

const useAccountKey = () => useOptionalAccounts()?.active?.id ?? "";

/**
 * Hands a file to another app, for the same account. It stays in this tab's memory: a file is
 * never stored on the device or put in an address.
 */
export function useHandFile(): (app: FileApp, file: File) => void {
  const account = useAccountKey();
  return (app, file) => {
    handed = { app, account, file, at: Date.now() };
  };
}

/** Gives this app the file meant for it, once, when it is ready to show what is in it. */
export function useHandedFile(app: FileApp, ready: boolean, receive: (file: File) => void): void {
  const account = useAccountKey();
  const latest = useRef(receive);
  latest.current = receive;
  useEffect(() => {
    if (!ready || handed?.app !== app) return;
    const { file, account: owner, at } = handed;
    handed = undefined;
    if (owner === account && Date.now() - at < KEPT_MS) latest.current(file);
  }, [app, ready, account]);
}
