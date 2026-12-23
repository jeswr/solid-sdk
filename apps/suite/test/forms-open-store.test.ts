// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { openFormsStore } from "../src/apps/forms/lib/data/open-store";
import type { FormModel } from "../src/apps/forms/lib/runtime";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";

const root = "https://pod.example/";
const form: FormModel = {
  shape: "https://pod.example/forms/draft#form",
  targetClass: "https://schema.org/Answer",
  label: "Swap day",
  groups: [],
  fields: [
    {
      path: "https://jeswr.org/ns/forms/answer/bring",
      key: "bring",
      label: "What will you bring?",
      kind: "text",
      datatype: "http://www.w3.org/2001/XMLSchema#string",
      minCount: 1,
      maxCount: 1,
      severity: "violation",
    },
  ],
};
/** The person's own pod, read by the real SHACL runtime rather than the demo's double. */
const own = (fetch: typeof globalThis.fetch) =>
  ({
    mode: "solid",
    webId: `${root}profile/card#me`,
    displayName: "Robin",
    storageUrl: root,
    fetch,
    publicFetch: fetch,
    subscribe: () => () => {},
  }) as unknown as PodSession;

describe("Forms in a person's own pod", () => {
  it("fills in a form read back from the pod and lists the answer", async () => {
    // The SHACL runtime used to refuse every form that had been read from a pod.
    const pod = createDemoPod({ root });
    const saved = await (await openFormsStore(own(pod.fetch))).saveForm(form);
    const store = await openFormsStore(own(pod.fetch));
    const { forms, skipped } = await store.listForms();
    expect(skipped).toEqual([]);
    const loaded = forms[0] as FormModel;
    expect(loaded).toMatchObject({ shape: saved.shape, label: "Swap day" });
    const key = loaded.fields[0]?.key as string;
    expect(store.validate(loaded, {}).valid).toBe(false);
    expect(store.validate(loaded, { [key]: "Garlic" }).valid).toBe(true);
    const response = await store.submit(loaded, { [key]: "Garlic" });
    expect(await store.listResponses(loaded)).toEqual([response]);
    expect(response.values[key]).toBe("Garlic");
    const renamed = await store.saveForm({ ...loaded, label: "Swap morning" });
    expect(renamed.label).toBe("Swap morning");
    expect(await store.listResponses(renamed)).toHaveLength(1);
  });
});
