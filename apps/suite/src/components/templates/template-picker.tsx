// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import {
  BUILTIN_TEMPLATES,
  type TemplateApp,
  TemplateImageError,
  type UserTemplate,
} from "@jeswr/suite-templates";
import { Button, TemplateGallery, type TemplateGalleryItem, toast } from "@jeswr/suite-ui";
import { LayoutTemplate } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toastFailure } from "@/lib/load-failure";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import type { SuiteTemplate } from "@/lib/templates/create";
import { templatesForSession } from "@/lib/templates/store";
export function TemplatePicker({
  session,
  app,
  open,
  onOpenChange,
  beforeOpen,
}: {
  session: PodSession;
  app?: TemplateApp | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  beforeOpen?: (() => Promise<void>) | undefined;
}) {
  const router = useRouter();
  const [users, setUsers] = useState<UserTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries collection loading
  useEffect(() => {
    const token = ++generation.current;
    setUsers([]);
    if (!open) return;
    setLoading(true);
    setError(undefined);
    void templatesForSession(session)
      .then((store) => store.list(app))
      .then((items) => {
        if (token === generation.current) setUsers(items);
      })
      .catch(() => {
        if (token === generation.current)
          setError("Couldn't load your templates. Built-in templates are still available.");
      })
      .finally(() => {
        if (token === generation.current) setLoading(false);
      });
    return () => {
      ++generation.current;
    };
  }, [session, app, open, attempt]);
  const templates: SuiteTemplate[] = [
    ...BUILTIN_TEMPLATES.filter((item) => !app || item.app === app),
    ...users,
  ];
  const items: TemplateGalleryItem[] = templates.map((item) =>
    item.source === "builtin" ? item : { id: item.id, source: "user", ...item.data },
  );
  const run = async (work: () => Promise<void>) => {
    const token = generation.current;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      if (generation.current === token)
        toastFailure(
          error,
          error instanceof TemplateImageError
            ? error.message
            : "Couldn't complete the template action. Please try again.",
        );
    } finally {
      setBusy(false);
    }
  };
  return (
    <TemplateGallery
      open={open}
      onOpenChange={onOpenChange}
      items={items}
      loading={loading}
      busy={busy}
      error={error}
      onRetry={() => setAttempt((value) => value + 1)}
      // Only images in the signed-in storage load without a click; others show text (sst-lxmv).
      allowPreviewImage={(url) => isWithinPodScope(session.storageUrl, url)}
      onChoose={(item) => {
        const template = templates.find((value) => value.id === item.id);
        if (!template) return;
        void run(async () => {
          const token = generation.current;
          const content =
            template.source === "user"
              ? await (await templatesForSession(session)).content(template)
              : undefined;
          // The document editor comes with it, so it loads only when it is used.
          const { createFromTemplate } = await import("@/lib/templates/create");
          const href = await createFromTemplate(session, template, content);
          await beforeOpen?.();
          if (generation.current !== token) return;
          onOpenChange(false);
          router.push(href);
        });
      }}
      onDelete={(item) => {
        const template = users.find((value) => value.id === item.id);
        if (template)
          void run(async () => {
            await (await templatesForSession(session)).delete(template);
            setUsers((current) => current.filter((value) => value.id !== template.id));
          });
      }}
    />
  );
}
export function TemplateLauncher({
  app,
  label = "From template…",
  session: provided,
  beforeOpen,
}: {
  app?: TemplateApp;
  label?: string;
  session?: PodSession;
  beforeOpen?: () => Promise<void>;
}) {
  const state = usePodSessionState();
  const session = provided ?? (state.status === "ready" ? state.session : undefined);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" disabled={!session} onClick={() => setOpen(true)}>
        <LayoutTemplate size={16} aria-hidden="true" />
        {label}
      </Button>
      {session && (
        <TemplatePicker
          key={`${session.webId}:${session.storageUrl}`}
          session={session}
          app={app}
          beforeOpen={beforeOpen}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
