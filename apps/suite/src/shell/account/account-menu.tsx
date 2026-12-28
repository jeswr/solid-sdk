// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Separator,
  toast,
} from "@jeswr/suite-ui";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toastFailure } from "@/lib/load-failure";
import { routeAfterSwitch } from "../lib/account-route";
import { mayLeave } from "../lib/leave-warning";
import { reportProblemUrl } from "../lib/report-problem";
import { appForPath } from "../registry";
import { useAccounts } from "../session/accounts-provider";
import { resetDemo } from "../session/reset-demo";
import { unsavedDrafts } from "../session/unsaved-drafts";
import { useDisplayPreferences } from "../settings/display";
import { ShellLink } from "../shell-link";
import { ShortcutHelpSheet } from "../shortcuts/help-sheet";
import { AccountAvatar, AccountCard } from "./account-card";

export function AccountMenu() {
  const t = useT();
  // Settings › Advanced › "Show Account IDs in lists" (02 §9).
  const { accountIds } = useDisplayPreferences();
  const { active, accounts, switchTo, signOut, signOutAll } = useAccounts();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState(false);
  const [help, setHelp] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [reset, setReset] = useState<"asking" | "resetting">();
  /** A sign-out that would delete unsaved work, waiting for a yes. */
  const [losing, setLosing] = useState<{ all: boolean; what: string }>();
  const nextDialog = useRef<"help" | "about" | "reset" | (() => void) | null>(null);
  if (!active) return null;
  const startAgain = async () => {
    setReset("resetting");
    try {
      // The open item may not exist in a fresh demo, so start from the app's first page.
      await resetDemo(appForPath(pathname)?.basePath ?? "/home");
    } catch (error) {
      setReset(undefined);
      toastFailure(error, "Couldn't reset the demo. Please try again.");
    }
  };
  const askToSignOut = (all: boolean) => {
    const what = unsavedDrafts(all ? undefined : [active]);
    if (!what) return void signout(all);
    nextDialog.current = () => setLosing({ all, what });
    setOpen(false);
  };
  const signout = async (all: boolean) => {
    if (!mayLeave()) return;
    setOpen(false);
    // Signing out of the active account leaves the others signed in; the first one takes over.
    const next = all ? undefined : accounts.find((account) => account.id !== active.id);
    const current = location.pathname + location.search + location.hash;
    try {
      await (all ? signOutAll() : signOut(active.id));
    } catch {
      toast.error(t("account.signOutError"));
    } finally {
      if (!next) router.replace("/welcome");
      else {
        const destination = routeAfterSwitch(current);
        if (destination !== current) router.replace(destination);
        toast(t("account.nowUsing", { name: next.name }));
      }
    }
  };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {/* No aria-label: the sr-only sentence names it, so the name and its text agree
              (axe label-content-name-mismatch, WCAG 2.5.3). */}
          <Button ref={trigger} className="suite-shell-icon-button" variant="ghost">
            <span className="suite-sr-only">{t("account.trigger", { name: active.name })}</span>
            {/* Initials are decoration; the name is the sentence above (WCAG 2.5.3). */}
            <span aria-hidden="true">
              <AccountAvatar account={active} />
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={t("account.menu")}
          className="w-80 max-w-[calc(100vw-2rem)] max-h-[85dvh] overflow-y-auto shadow-(--shadow-2)"
          onCloseAutoFocus={(event) => {
            const dialog = nextDialog.current;
            if (dialog) {
              event.preventDefault();
              trigger.current?.focus();
              nextDialog.current = null;
              if (typeof dialog === "function") dialog();
              else if (dialog === "about") setAbout(true);
              else if (dialog === "reset") setReset("asking");
              else setHelp(true);
            }
          }}
        >
          <div className="account-menu-content">
            <AccountCard account={active} />
            <Separator />
            {accounts.some((account) => account.id !== active.id) && (
              <section aria-label={t("account.switch")}>
                <h2 className="text-sm font-semibold">{t("account.switch")}</h2>
                {accounts
                  .filter((account) => account.id !== active.id)
                  .map((account) => (
                    <Button
                      key={account.id}
                      variant="ghost"
                      className="h-auto w-full justify-start whitespace-normal py-2 text-left"
                      onClick={() => {
                        if (!mayLeave()) return;
                        setOpen(false);
                        const current = location.pathname + location.search + location.hash;
                        switchTo(account.id);
                        const destination = routeAfterSwitch(current);
                        if (destination !== current) router.push(destination);
                        toast(t("account.nowUsing", { name: account.name }));
                      }}
                    >
                      <AccountAvatar account={account} />
                      <span>
                        {account.name}
                        <span className="block text-xs text-muted-foreground">
                          {new URL(account.storageUrl).host}
                        </span>
                        {accountIds && (
                          <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            <span className="suite-sr-only">{t("account.id")}: </span>
                            {account.webId}
                          </span>
                        )}
                      </span>
                    </Button>
                  ))}
              </section>
            )}
            <Button asChild variant="ghost" className="justify-start">
              <a
                href={`/signin?add=1&next=${encodeURIComponent(typeof location === "undefined" ? pathname : location.pathname + location.search + location.hash)}`}
              >
                {t("account.add")}
              </a>
            </Button>
            <Button asChild variant="ghost" className="justify-start">
              <ShellLink href="/settings" onClick={() => setOpen(false)}>
                {t("settings.title")}
              </ShellLink>
            </Button>
            {active.kind === "demo" && (
              <Button
                variant="ghost"
                className="justify-start"
                onClick={() => {
                  nextDialog.current = "reset";
                  setOpen(false);
                }}
              >
                Reset demo
              </Button>
            )}
            {active.kind !== "extension" && (
              <Button variant="ghost" className="justify-start" onClick={() => askToSignOut(false)}>
                {t("account.signOut")}
              </Button>
            )}
            <Button variant="ghost" className="justify-start" onClick={() => askToSignOut(true)}>
              {t("account.signOutAll")}
            </Button>
            <Separator />
            <Button
              variant="ghost"
              className="shell-for-keyboards justify-start"
              onClick={() => {
                nextDialog.current = "help";
                setOpen(false);
              }}
            >
              {t("account.shortcuts")}
            </Button>
            <Button asChild variant="ghost" className="justify-start">
              <ShellLink href="/feedback">{t("shell.feedback")}</ShellLink>
            </Button>
            <Button asChild variant="ghost" className="h-auto justify-start py-2">
              <a
                href={reportProblemUrl({
                  app: appForPath(pathname)?.name ?? "Home",
                  route: pathname,
                })}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span className="grid text-start">
                  {t("account.report")}
                  <span className="text-xs font-normal text-muted-foreground">
                    Opens GitHub, needs an account
                  </span>
                </span>
              </a>
            </Button>
            <Button
              variant="ghost"
              className="justify-start"
              onClick={() => {
                nextDialog.current = "about";
                setOpen(false);
              }}
            >
              {t("account.about")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <Dialog open={about} onOpenChange={setAbout}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogTitle>{t("account.about")}</DialogTitle>
          <DialogDescription>{t("account.description")}</DialogDescription>
          <p>
            {t("account.version", { version: process.env.NEXT_PUBLIC_SUITE_VERSION ?? "preview" })}
          </p>
          <p>{t("account.licence")}</p>
          <a
            href="https://github.com/jeswr/solid-sdk/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("account.readLicence")}
          </a>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!reset}
        onOpenChange={(value) => {
          if (!value && reset === "asking") setReset(undefined);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the demo?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything you have added or changed in the demo, in every app, will be deleted. You
              can't undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={reset === "resetting"}
              onClick={() => setReset(undefined)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={reset === "resetting"}
              onClick={() => void startAgain()}
            >
              Reset demo
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!losing} onOpenChange={(value) => !value && setLosing(undefined)}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out and lose unsaved work?</AlertDialogTitle>
            <AlertDialogDescription>
              Work in {losing?.what} hasn't been saved to your pod, and signing out deletes it from
              this device. To keep it, cancel and save it there first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setLosing(undefined)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setLosing(undefined);
                void signout(!!losing?.all);
              }}
            >
              Sign out
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ShortcutHelpSheet
        open={help}
        onOpenChange={(value) => {
          setHelp(value);
          if (!value) requestAnimationFrame(() => trigger.current?.focus());
        }}
      />
    </>
  );
}
