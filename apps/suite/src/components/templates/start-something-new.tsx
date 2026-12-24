// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { BUILTIN_TEMPLATES, TEMPLATE_APPS } from "@jeswr/suite-templates";
import { Button } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toastFailure } from "@/lib/load-failure";
import type { PodSession } from "@/lib/session/pod-session";
import { TemplateLauncher } from "./template-picker";
export function StartSomethingNew({ session }: { session: PodSession }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const currentSession = useRef(session);
  currentSession.current = session;
  return (
    <section className="su-template-start" aria-labelledby="start-something-new">
      <h2 id="start-something-new">Start something new</h2>
      <div className="su-template-filters">
        {TEMPLATE_APPS.map((app) => {
          const template = BUILTIN_TEMPLATES.find((item) => item.app === app);
          if (!template) return null;
          return (
            <Button
              key={app}
              variant="outline"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                // The document editor comes with it, so it loads only when it is used.
                void import("@/lib/templates/create")
                  .then(({ createFromTemplate }) => createFromTemplate(session, template))
                  .then((href) => {
                    if (currentSession.current === session) router.push(href);
                  })
                  .catch((error: unknown) =>
                    toastFailure(error, "Couldn't create from this template. Please try again."),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              {app[0]?.toUpperCase()}
              {app.slice(1)}: {template.name}
            </Button>
          );
        })}
        <TemplateLauncher session={session} label="More templates" />
      </div>
    </section>
  );
}
