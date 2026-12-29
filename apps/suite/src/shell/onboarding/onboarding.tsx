// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * /onboarding (02-suite-shell §8.3): three steps with Skip always visible.
 * Completion is stored per account in preferences (`onboarding`); once it is
 * complete or skipped, visiting /onboarding goes straight to the start page.
 * Only a finished signup routes here, so existing accounts never see it.
 */

import { useT } from "@jeswr/suite-i18n/react";
import { Button, Input, Label, LoadingSkeleton } from "@jeswr/suite-ui";
import { HardDrive, Lock, Plug, Sparkles, Upload, UsersRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { usePageText } from "@/lib/page-text";
import { AccountAvatar } from "../account/account-card";
import { useHeadingTitle } from "../heading-title";
import {
  moveStep,
  ONBOARDING_STEPS,
  type OnboardingState,
  type OnboardingStepIndex,
  onboardingFinished,
  storageHost,
} from "../lib/onboarding";
import { appForPath } from "../lib/registry";
import { useAccounts } from "../session/accounts-provider";
import { SessionGuard } from "../session/session-guard";
import type { SuiteAccount } from "../session/types";
import { useAllPreferences, usePreferences } from "../settings/preferences";
import { useStartPage } from "../settings/start-page";
import { messages } from "./messages";
import styles from "./onboarding.module.css";
import {
  loadProfileEditor,
  type ProfileEditor,
  ProfileWriteError,
  READ_ONLY_PROFILE,
} from "./profile";

/** Name and photo become editable once the profile turns out to be writable. */
export function useProfileEditor(account: SuiteAccount): ProfileEditor {
  const { fetchFor, status } = useAccounts();
  const [editor, setEditor] = useState<{ id: string; editor: ProfileEditor } | null>(null);
  // The provider hands out a new `fetchFor` (and account object) on each render; reading them
  // through a ref keys the profile read on the account itself, so re-renders don't re-read it.
  const latest = useRef({ account, fetchFor });
  latest.current = { account, fetchFor };
  const hasFetchFor = Boolean(fetchFor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the account's identity.
  useEffect(() => {
    const { account, fetchFor } = latest.current;
    if (account.kind !== "solid" || !fetchFor) return;
    const controller = new AbortController();
    let fetchImpl: typeof fetch;
    try {
      fetchImpl = fetchFor(account);
    } catch {
      return;
    }
    void loadProfileEditor(account, fetchImpl, { signal: controller.signal }).then((loaded) => {
      if (!controller.signal.aborted) setEditor({ id: account.id, editor: loaded });
    });
    return () => controller.abort();
    // `status` re-reads after a re-sign-in when the session had ended at the first read.
  }, [account.id, account.kind, account.webId, account.storageUrl, hasFetchFor, status]);
  return editor?.id === account.id ? editor.editor : READ_ONLY_PROFILE;
}

/** These steps come before the shell, so they don't open with its outline. */
function Opening() {
  const t = usePageText(messages);
  return (
    <main id="main-content" className="shell-loading">
      <LoadingSkeleton label={t("loading")} />
    </main>
  );
}

export function OnboardingPage() {
  return (
    <Suspense fallback={<Opening />}>
      <SessionGuard loading={<Opening />}>
        <Onboarding />
      </SessionGuard>
    </Suspense>
  );
}

function Onboarding() {
  const t = usePageText(messages);
  const { active } = useAccounts();
  const { preferences, ready } = useAllPreferences();
  const onboarding = usePreferences("onboarding");
  const router = useRouter();
  const startPage = useStartPage();
  const [index, setIndex] = useState<OnboardingStepIndex>(0);
  const leaving = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const finished = onboardingFinished(preferences.onboarding);
  useHeadingTitle(active && ready && !finished ? "Solid Suite" : undefined, "/onboarding");
  const profile = useProfileEditor(active ?? SIGNED_OUT);
  useEffect(() => {
    if (ready && finished && !leaving.current) router.replace(startPage);
  }, [ready, finished, router, startPage]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus follows the step change.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [index]);
  if (!active || !ready || (finished && !leaving.current)) return <Opening />;
  const finish = (state: Exclude<OnboardingState, "not-started">) => {
    leaving.current = true;
    onboarding.update(state);
  };
  const go = (by: -1 | 1) => {
    moved.current = true;
    setIndex((current) => moveStep(current, by));
  };
  const step = ONBOARDING_STEPS[index];
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.brand}>
          <svg viewBox="0 0 40 40" width="32" height="32" aria-hidden="true">
            <polygon points="20,3 35,12 35,28 20,37 5,28 5,12" fill="currentColor" />
          </svg>
          Solid Suite
        </span>
        <Button
          variant="ghost"
          aria-label={t("skipSetup")}
          onClick={() => {
            finish("skipped");
            router.replace(startPage);
          }}
        >
          {t("skip")}
        </Button>
      </header>
      <main id="main-content" className={styles.main}>
        <section className={styles.card} aria-labelledby="onboarding-title">
          <div className={styles.counter}>
            <span className={styles.dots} aria-hidden="true">
              {ONBOARDING_STEPS.map((item, position) => (
                <span key={item.id} data-current={position === index} />
              ))}
            </span>
            <p>{t("counter", { step: index + 1, total: ONBOARDING_STEPS.length })}</p>
          </div>
          <h1 id="onboarding-title" ref={heading} tabIndex={-1} className={styles.title}>
            {t(step.id)}
          </h1>
          {index === 0 && <PodStep account={active} />}
          {index === 1 && <YoursStep account={active} profile={profile} />}
          {index === 2 && <DataStep onChoose={() => finish("complete")} />}
          <div className={styles.nav}>
            {index > 0 && (
              <Button variant="outline" onClick={() => go(-1)}>
                {t("back")}
              </Button>
            )}
            {index < 2 && <Button onClick={() => go(1)}>{t("next")}</Button>}
          </div>
        </section>
      </main>
    </div>
  );
}

const SIGNED_OUT: SuiteAccount = {
  id: "",
  webId: "",
  name: "",
  storageUrl: "",
  kind: "demo",
};

function PodStep({ account }: { account: SuiteAccount }) {
  const t = usePageText(messages);
  const host = storageHost(account.storageUrl);
  return (
    <>
      <figure className={styles.diagram}>
        <svg viewBox="0 0 200 120" aria-hidden="true" className={styles.hexagons}>
          <line x1="100" y1="60" x2="30" y2="25" />
          <line x1="100" y1="60" x2="170" y2="25" />
          <line x1="100" y1="60" x2="100" y2="112" />
          <polygon className={styles.satellite} points="30,12 41,18 41,32 30,38 19,32 19,18" />
          <polygon
            className={styles.satellite}
            points="170,12 181,18 181,32 170,38 159,32 159,18"
          />
          <polygon
            className={styles.satellite}
            points="100,98 111,104 111,118 100,124 89,118 89,104"
          />
          <polygon className={styles.pod} points="100,22 133,41 133,79 100,98 67,79 67,41" />
        </svg>
        <figcaption>
          <strong dir="auto">{account.name}</strong>
          <span className={styles.host} dir="ltr">
            {host}
          </span>
        </figcaption>
      </figure>
      <ul className={styles.concepts}>
        <li>
          <HardDrive aria-hidden="true" size={20} />
          <span>
            <strong>{t("storage")}</strong> {t("storageBody")}
          </span>
        </li>
        <li>
          <Lock aria-hidden="true" size={20} />
          <span>
            <strong>{t("private")}</strong> {t("privateBody")}
          </span>
        </li>
        <li>
          <UsersRound aria-hidden="true" size={20} />
          <span>
            <strong>{t("control")}</strong> {t("controlBody")}
          </span>
        </li>
      </ul>
    </>
  );
}

const THEMES = ["system", "light", "dark"] as const;

function YoursStep({ account, profile }: { account: SuiteAccount; profile: ProfileEditor }) {
  const t = usePageText(messages);
  const suite = useT();
  const theme = usePreferences("theme");
  const { updateAccountDisplay } = useAccounts();
  const [name, setName] = useState(account.name);
  type Saved = "nameSaved" | "photoSaved";
  const [status, setStatus] = useState<Saved | "saving" | ProfileWriteError["reason"]>();
  const save = async (task: Promise<unknown> | undefined, done: Saved) => {
    if (!task) return;
    setStatus("saving");
    try {
      await task;
      setStatus(done);
    } catch (cause) {
      setStatus(cause instanceof ProfileWriteError ? cause.reason : "saveFailed");
    }
  };
  return (
    <>
      {profile.writable ? (
        <div className={styles.field}>
          <Label htmlFor="onboarding-name">{t("name")}</Label>
          <Input
            id="onboarding-name"
            dir="auto"
            value={name}
            autoComplete="name"
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              const trimmed = name.trim();
              if (trimmed && trimmed !== account.name)
                void save(
                  // The account menu shows the new name at once, not after the next sign-in.
                  profile
                    .saveName?.(trimmed)
                    .then(() => updateAccountDisplay?.(account.id, { name: trimmed })),
                  "nameSaved",
                );
            }}
          />
          <div className={styles.photo}>
            <AccountAvatar account={account} size="lg" />
            <label className={styles.photoButton}>
              {t(account.photoUrl ? "changePhoto" : "photo")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="suite-sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file)
                    void save(
                      profile
                        .uploadPhoto?.(file)
                        .then((photoUrl) => updateAccountDisplay?.(account.id, { photoUrl })),
                      "photoSaved",
                    );
                }}
              />
            </label>
          </div>
        </div>
      ) : (
        <div className={styles.field}>
          <p className={styles.label}>{t("name")}</p>
          <p dir="auto" className={styles.name}>
            {account.name}
          </p>
          <p className={styles.hint}>{t("nameInfo")}</p>
        </div>
      )}
      <fieldset className={styles.fieldset}>
        <legend>{suite("appearance.theme")}</legend>
        <div className="settings-choice-row">
          {THEMES.map((value) => (
            <label className="settings-theme" key={value}>
              <span className="settings-theme-preview" data-preview={value} aria-hidden="true" />
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="onboarding-theme"
                  value={value}
                  checked={theme.value === value}
                  onChange={() => theme.update(value)}
                />
                {suite(`appearance.${value}`)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status" className={styles.hint}>
        {status && t(status)}
      </p>
    </>
  );
}

function DataStep({ onChoose }: { onChoose: () => void }) {
  const t = usePageText(messages);
  const suite = useT();
  // "Start fresh" opens the account's chosen start page (Settings › Appearance).
  const startPage = useStartPage();
  const startName = suite(`apps.${appForPath(startPage)?.slug ?? "home"}`);
  const choices = [
    { href: "/connect", title: t("connect"), body: t("connectBody"), Icon: Plug },
    { href: "/drive/my", title: t("upload"), body: t("uploadBody"), Icon: Upload },
    {
      href: startPage,
      title: t("fresh"),
      body: t("freshBody", { page: startName }),
      Icon: Sparkles,
    },
  ];
  return (
    <ul className={styles.choices}>
      {choices.map(({ href, title, body, Icon }) => (
        <li key={title}>
          <Link href={href} className={styles.choice} onClick={onChoose}>
            <Icon aria-hidden="true" size={24} />
            <span>
              <span className={styles.choiceTitle}>{title}</span>
              <span className={styles.choiceBody}>{body}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
