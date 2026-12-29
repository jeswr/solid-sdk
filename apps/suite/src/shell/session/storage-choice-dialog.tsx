// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { useAccounts } from "./accounts-provider";

/** A storage as people read it: its host and folder, without the scheme or trailing slash. */
export function storageLabel(storage: string): string {
  const { host, pathname } = new URL(storage);
  let path = pathname.replace(/\/$/u, "");
  try {
    path = decodeURI(path);
  } catch {
    /* Shown as written. */
  }
  return `${host}${path}`;
}

/**
 * Asks which storage to use when someone signs in with a WebID that names several. Every choice
 * is one press, in the profile's own order: the suite does not know which one they mean.
 */
export function StorageChoiceDialog() {
  const t = useT();
  const { storageRequest: request } = useAccounts();
  if (!request) return null;
  return (
    <AlertDialog open onOpenChange={() => request.answer()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("signin.storage.title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("signin.storage.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="shell-storage-choices">
          {request.storages.map((storage) => (
            <li key={storage}>
              <Button variant="outline" onClick={() => request.answer(storage)}>
                <bdi>{storageLabel(storage)}</bdi>
              </Button>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          {/* Closing answers. Radix moves focus here, the one safe place to start. */}
          <AlertDialogCancel variant="ghost">{t("signin.cancel")}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
