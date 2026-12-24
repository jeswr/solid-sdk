// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import type { TriggerSlug } from "@jeswr/solid-health-diary";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import {
  createDiaryPreferencesStore,
  DEFAULT_DIARY_PREFERENCES,
  type DiaryPreferences,
  DiarySettingsInvalidError,
} from "../lib/data/diary-preferences";
import { HealthPrivacyError } from "../lib/model/privacy";
import { useHealth } from "./health-context";

interface DiaryMode {
  enabled: boolean;
  preferences: DiaryPreferences;
  trigger: TriggerSlug;
  chooseTrigger(trigger: TriggerSlug): void;
  visitOnly: boolean;
  loading: boolean;
  readError: boolean;
  /** The settings were read but hold a value this build does not know; `reset` recovers. */
  invalid: boolean;
  saving: boolean;
  error: string;
  activate(): void;
  forVisit(): void;
  endVisit(): void;
  retry(): void;
  /** Replace unreadable settings with the defaults, conditionally on the stored version. */
  reset(): Promise<void>;
  save(value: DiaryPreferences): Promise<void>;
}
const Context = createContext<DiaryMode | null>(null);
export function DiaryModeProvider({ children }: { children: ReactNode }) {
  const { session, boot } = useHealth();
  const leftUnsaved = useLeftUnsaved(session);
  const store = useMemo(
    () => createDiaryPreferencesStore(session.fetch, session.storageUrl, session.webId),
    [session],
  );
  const [preferences, setPreferences] = useState(DEFAULT_DIARY_PREFERENCES);
  const [visit, setVisit] = useState(false);
  const [visitTrigger, setVisitTrigger] = useState<TriggerSlug | undefined>();
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const writing = useRef(false),
    generation = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision explicitly retries a failed settings read
  useEffect(() => {
    if (!active || boot.status !== "ready") return;
    let live = true;
    setLoading(true);
    const token = generation.current;
    void store
      .read()
      .then(
        (value) => {
          if (live && generation.current === token) {
            setPreferences(value);
            setReadError(false);
            setInvalid(false);
            setError("");
          }
        },
        (failure: unknown) => {
          if (live) {
            const unknownValue = failure instanceof DiarySettingsInvalidError;
            setReadError(true);
            setInvalid(unknownValue);
            setError(
              unknownValue
                ? "Your diary settings hold a value this version of Health doesn't recognise. Reset them to the defaults to change them here."
                : "Couldn't load diary settings. Check your connection and retry.",
            );
          }
        },
      )
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [active, store, boot.status, revision]);
  const activate = useCallback(() => setActive(true), []);
  const forVisit = useCallback(() => setVisit(true), []);
  async function save(value: DiaryPreferences, resetting = false) {
    if (writing.current || loading || (readError && !resetting)) return;
    writing.current = true;
    generation.current++;
    setSaving(true);
    setError("");
    try {
      setPreferences(resetting ? await store.reset() : await store.save(value));
      setReadError(false);
      setInvalid(false);
      setVisit(false);
      setVisitTrigger(undefined);
    } catch (error) {
      // Stored but unconfirmed: the pod holds the new value, so show it under the message (D1).
      if (error instanceof HealthPrivacyError && !error.removed) {
        setPreferences(value);
        setReadError(false);
        setInvalid(false);
      }
      setError(
        error instanceof HealthPrivacyError
          ? error.message
          : "Couldn't save diary settings. Check your connection and try again.",
      );
      // No second try: it would replace settings that may have been changed since.
      leftUnsaved({
        app: "Health",
        what: "diary settings",
        ...(error instanceof HealthPrivacyError &&
          !error.removed &&
          !error.unwritten && { act: "check who can see" }),
        detail: error instanceof HealthPrivacyError ? error.message : undefined,
      });
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return (
    <Context
      value={{
        enabled: visit || preferences.enabled,
        preferences,
        trigger: visitTrigger ?? preferences.trigger,
        chooseTrigger: (trigger) => {
          if (loading || readError || writing.current) return;
          if (visit && !preferences.enabled) setVisitTrigger(trigger);
          else void save({ ...preferences, trigger });
        },
        visitOnly: visit && !preferences.enabled,
        loading,
        readError,
        invalid,
        saving,
        error,
        activate,
        forVisit,
        endVisit: () => {
          setVisit(false);
          setVisitTrigger(undefined);
        },
        retry: () => {
          if (writing.current || loading) return;
          setLoading(true);
          setRevision((value) => value + 1);
        },
        reset: () => (invalid ? save(DEFAULT_DIARY_PREFERENCES, true) : Promise.resolve()),
        save: (value) => save(value),
      }}
    >
      {children}
    </Context>
  );
}
export function useDiaryMode() {
  const value = useContext(Context);
  if (!value) throw new Error("Diary mode provider is required");
  const { activate } = value;
  useEffect(activate, [activate]);
  return value;
}
