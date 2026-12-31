// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { serialize } from "@jeswr/rdf-serialize";
import type { AccessBinding } from "./access";
import type { PolicyIdentity, ResourceAssertion } from "./commit";
import type { containerVersions } from "./container-versions";
import {
  type DescriptionPatch,
  DriveDescriptionError,
  type fileDescriptions,
  verifyDescriptionLink,
} from "./file-description";
import { isomorphicGraph } from "./rdf";
import { readBackTooLarge } from "./read-back";
import { isCheckedTag } from "./server-gaps";

/** CSS 7 replaces a file's description on PUT. Keep the file's own facts out
 * of the patch and never replace a description added by a competing edit. */
export async function prepareDescriptionEdit(
  file: string,
  headers: Headers,
  payload: Blob | string,
  type: string,
  descriptions: ReturnType<typeof fileDescriptions>,
  binding: AccessBinding,
) {
  if (file.endsWith("/")) return;
  const before = await descriptions.capture(file, headers);
  if (!before) return;
  const checks = {
    confirm: () => descriptions.confirm(before),
    verify: (current: Headers) => verifyDescriptionLink(file, current, before),
  };
  if (!before.data.size) return { ...checks, edit: undefined };
  if (isCheckedTag(headers.get("etag")) || readBackTooLarge(payload, type))
    throw new DriveDescriptionError();
  // Serialise before the PUT, while an unsupported value can still stop it.
  const backup = {
    body: await serialize([...before.data], { format: "text/turtle" }),
    type: "text/turtle",
    suffix: "-description.ttl",
  };
  let sent = false;
  const edit = {
    // A failed final check leaves the file intact. A lost PUT response may not.
    observe:
      (http: typeof fetch): typeof fetch =>
      async (input, init) => {
        if (init?.method !== "PUT") return http(input, init);
        sent = true;
        const response = await http(input, init);
        if (response.status >= 400 && response.status < 500) sent = false;
        return response;
      },
    get sent() {
      return sent;
    },
    backup,
    binding,
    async restore(
      identity: ResourceAssertion,
      versions: ReturnType<typeof containerVersions>,
      policies: readonly PolicyIdentity[],
      checkAccess: () => Promise<void>,
      send: (url: string, init: DescriptionPatch) => Promise<Response>,
    ) {
      const current = await descriptions.target(identity);
      if (isomorphicGraph(current.data, before.data)) return identity.etag;
      // Only an insert, conditional on the new server facts, can use the
      // post-write version. It gives no authority to roll back the file.
      const recheck = async () => {
        await binding.recheck();
        await checkAccess();
      };
      const parents = await versions.prepare(file);
      const result = await descriptions.copy(
        before,
        identity,
        identity,
        payload,
        type,
        recheck,
        [...policies, ...binding.identities, ...parents],
        send,
      );
      versions.committed(parents, result.response);
      await recheck();
      return result.etag;
    },
  };
  return { ...checks, edit };
}
