// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { containedResources } from "@jeswr/ldp-container";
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
  type ChipSearch,
  ChipText as SharedChipText,
  ChipTextarea as SharedChipTextarea,
} from "@jeswr/suite-ui/chips";
import { type ComponentProps, useMemo } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model";
import { noteAddresses, noteChoices } from "@/apps/notes/lib/links";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { suitePageFor } from "@/lib/pod-links";
import { encodeRef } from "@/lib/refs";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { useOptionalShellSearchSource } from "@/shell/search/search-context";

export const chipHref = (ref: ChipRef) => sdkChipHref(ref, encodeRef);

/** A numbered sibling can be the note that had the old address. In that
 * case keep the link's own words and let Notes present the choices. */
async function ambiguousNote(iri: string, moved: string, fetch: typeof globalThis.fetch) {
  const folder = new URL(".", moved).href;
  try {
    const { dataset } = await fetchRdf(folder, { fetch, headers: { "cache-control": "no-cache" } });
    const files = containedResources(dataset, folder).map(({ id }) => ({ url: id }));
    return noteChoices(files, iri).length > 1;
  } catch (error) {
    // Some stores serve the file without a container resource.
    return (error as { status?: number }).status !== 404;
  }
}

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
      transport && storageUrl
        ? async (ref: ChipRef) => {
            const active = () => session?.active?.() !== false;
            const unavailable = { ...ref, readable: false, icon: "lock" as const };
            if (!active()) return unavailable;
            const at = (iri: string) =>
              resolveChip(iri, { fetch: transport, label: ref.label, kind: ref.kind });
            let live = await at(ref.iri);
            if (!active()) return unavailable;
            // A note that was archived or brought back has another address, and its link still
            // opens it. One in Trash was deleted.
            if (live.gone && ref.kind === "note" && isOwnPodIri(ref.iri, storageUrl))
              for (const iri of noteAddresses(ref.iri)) {
                if (
                  ref.iri.split("#")[0] === iri ||
                  iri.includes("/.trash/") ||
                  !isOwnPodIri(iri, storageUrl)
                )
                  continue;
                const moved = await at(iri + new URL(ref.iri).hash);
                if (!active()) return unavailable;
                if (moved.readable) {
                  live = (await ambiguousNote(ref.iri, iri, transport))
                    ? { ...ref, readable: true, icon: ref.kind }
                    : { ...moved, iri: ref.iri };
                  if (!active()) return unavailable;
                  break;
                }
              }
            return live.owner && live.owner === webId ? { ...live, owner: "You" } : live;
          }
        : undefined,
    [transport, webId, storageUrl, session],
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
  return useMemo<ChipSearch>(() => {
    const find = createChipSearch(webIdsOnly ? undefined : source, people);
    return async (query, signal, early) => {
      if (session?.active?.() === false) return [];
      const found = await find(query, signal, (items) => {
        if (session?.active?.() !== false) early?.(items);
      });
      return session?.active?.() === false ? [] : found;
    };
  }, [source, people, webIdsOnly, session]);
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
