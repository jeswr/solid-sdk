// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { assertWithinPodScope, refuseRedirects } from "@jeswr/guarded-fetch";
import { NS } from "@jeswr/suite-vocab";
import { normaliseField } from "@/apps/home/lib/forms/field-types";
import { saveFormEdits } from "@/apps/home/lib/forms/write";
import { readResource, subjectOf } from "@/apps/home/lib/model/rdf";
import { serverConfirmsStorage } from "@/lib/session/server-storage";
import { isStrongEtag } from "@/lib/strong-etag";

export const storageField = normaliseField({
  label: "Storage",
  predicate: `${NS.PIM}storage`,
  kind: "url",
  mode: "iri",
});

/**
 * When someone hides the top folder, a server that named the storage on that
 * listing alone can no longer tell sign-in where it is. Only on confirmation,
 * keep that address in the account's own profile. Never replace a declaration.
 */
export async function keepStorageListed(storage: string, webId: string, send: typeof fetch) {
  const url = assertWithinPodScope(storage, `${storage}profile/card`);
  if (webId !== `${url}#me`) throw new Error("Unexpected profile address");
  const http = refuseRedirects(send);
  const fresh = () =>
    readResource((input, init) => http(input, { ...init, cache: "no-store" }), url);
  const { dataset, etag } = await fresh();
  const actor = subjectOf(dataset, webId);
  if (actor.iris(storageField.predicate).includes(storage)) return;
  if (
    actor.objects(storageField.predicate).length ||
    !isStrongEtag(etag) ||
    !(await serverConfirmsStorage(storage, send))
  )
    throw new Error("Couldn't verify your storage address");
  const result = await saveFormEdits(
    url,
    dataset,
    webId,
    [storageField],
    { [storageField.id]: storage },
    { etag, fetchImpl: http },
  );
  if (
    !result.ok ||
    !subjectOf((await fresh()).dataset, webId)
      .iris(storageField.predicate)
      .includes(storage)
  )
    throw new Error("Couldn't save your storage address");
}
