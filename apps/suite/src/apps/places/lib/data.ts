// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import { openPlacesRepository } from "@jeswr/solid-places";
import { openPodClient, sharePodDescription } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";

const demoBuilder = {};

export async function openPlaces(
  session: PodSession,
  onRegistrationWarning: (message: string) => void,
) {
  // The suite's explicitly non-enforcing demo pod predates storage-description
  // discovery. Reuse its own root listing as the empty description, then let the
  // public factory probe its advertised ACL. No backend is selected by the app.
  const transport: typeof fetch =
    session.mode === "demo"
      ? async (input, init) => {
          const response = await session.fetch(input, init);
          const request = input instanceof Request ? input : undefined;
          const url = request?.url ?? String(input);
          const method = init?.method ?? request?.method ?? "GET";
          if (
            url !== session.storageUrl ||
            response.headers.get("x-solid-demo-access-control") !== "none"
          )
            return response;
          if (method === "OPTIONS") {
            const metadata = await session.fetch(session.storageUrl, {
              method: "HEAD",
              redirect: "error",
            });
            const headers = new Headers(response.headers);
            for (const name of ["link", "wac-allow"]) {
              const value = metadata.headers.get(name);
              if (value) headers.set(name, value);
            }
            return new Response(null, { status: response.status, headers });
          }
          if (method !== "HEAD") return response;
          const headers = new Headers(response.headers);
          headers.append(
            "link",
            `<${session.storageUrl}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
          );
          return new Response(null, { status: response.status, headers });
        }
      : session.fetch;
  // The adapted demo headers belong only to Places. Use the tab's stable
  // demo opener for readers. The builder has no opener and must never queue
  // behind readers waiting for that same pod to be made.
  if (session.mode === "demo") sharePodDescription(transport, session.made ?? demoBuilder);
  const { storage } = await openPodClient({ fetch: transport, storageUrl: session.storageUrl });
  return openPlacesRepository({
    fetch: session.fetch,
    storageUrl: session.storageUrl,
    owner: session.webId,
    storage,
    // Used on an ACP pod only. Rules written another server's way refuse.
    acpDialect: "css",
    opening: { onRegistrationWarning },
  });
}
