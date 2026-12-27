// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ChipRef,
  createChipPeople,
  createChipSearch,
  resolveChip,
  chipHref as sdkChipHref,
} from "@jeswr/suite-sdk/chips";
import { isOwnPodIri, podScopedFetch } from "@jeswr/suite-sdk/pod-scoped-fetch";
import {
  Chip,
  ChipText as SharedChipText,
  ChipTextarea as SharedChipTextarea,
} from "@jeswr/suite-ui/chips";
import { type ComponentProps, useMemo } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { suitePageFor } from "@/lib/pod-links";
import { encodeRef } from "@/lib/refs";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { useOptionalShellSearchSource } from "@/shell/search/search-context";

export const chipHref = (ref: ChipRef) => sdkChipHref(ref, encodeRef);
export function SuiteChip({
  reference,
  ...editing
}: { reference: ChipRef } & Pick<
  ComponentProps<typeof Chip>,
  "selected" | "onSelect" | "onRemove"
>) {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const authenticatedFetch = session?.fetch;
  const storageUrl = session?.storageUrl;
  const demo = session?.mode === "demo";
  const webId = session?.webId;
  const transport = useMemo(() => {
    if (!authenticatedFetch || !storageUrl) return undefined;
    const scoped = podScopedFetch(authenticatedFetch, storageUrl);
    // The demo's fictional people exist only inside it, so the web can't answer for them.
    return demo
      ? (((input, init) =>
          isDemoAddress(input instanceof Request ? input.url : String(input))
            ? authenticatedFetch(input, init)
            : scoped(input, init)) satisfies typeof fetch)
      : scoped;
  }, [authenticatedFetch, storageUrl, demo]);
  const resolve = useMemo(
    () =>
      transport
        ? async (ref: ChipRef) => {
            const live = await resolveChip(ref.iri, {
              fetch: transport,
              label: ref.label,
              kind: ref.kind,
            });
            return live.owner && live.owner === webId ? { ...live, owner: "You" } : live;
          }
        : undefined,
    [transport, webId],
  );
  return (
    <Chip
      {...editing}
      reference={reference}
      resolve={resolve}
      href={(storageUrl && suitePageFor(reference, storageUrl)) || chipHref(reference)}
      resolveOnMount={!!session && isOwnPodIri(reference.iri, session.storageUrl)}
    />
  );
}

export function useChipSearch(session?: PodSession, webIdsOnly = false) {
  const source = useOptionalShellSearchSource();
  const people = useMemo(
    () =>
      session
        ? createChipPeople({
            ...session,
            contacts: async () => {
              const model = new ContactsModel(session.fetch, session.storageUrl);
              const entries = await model.loadPeople(await model.loadAddressBook());
              const loaded = await Promise.allSettled(
                entries.data.slice(0, 100).map(async (entry) => {
                  const person = await model.loadContact(entry.id);
                  if (webIdsOnly && !person.data.webId) return undefined;
                  return {
                    iri: person.data.webId ?? entry.id,
                    label: person.data.name,
                    kind: "person" as const,
                    card: entry.id,
                  };
                }),
              );
              return loaded.flatMap((result) =>
                result.status === "fulfilled" && result.value ? [result.value] : [],
              );
            },
          })
        : undefined,
    [session, webIdsOnly],
  );
  return useMemo(
    () => createChipSearch(webIdsOnly ? undefined : source, people),
    [source, people, webIdsOnly],
  );
}
export function ChipTextarea(props: ComponentProps<"textarea">) {
  const state = usePodSessionState();
  const search = useChipSearch(state.status === "ready" ? state.session : undefined);
  return <SharedChipTextarea {...props} search={search} />;
}
export function ChipText({
  text,
  plain,
}: {
  text: string;
  plain?: (value: string) => React.ReactNode;
}) {
  return (
    <SharedChipText
      text={text}
      plain={plain}
      renderChip={(reference) => <SuiteChip reference={reference} />}
    />
  );
}
