// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf } from "@jeswr/fetch-rdf";
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import { checkOwnerOnly, createOwnerOnlyDestinationVerifier } from "@jeswr/pod-access";
import { isAuxiliaryResource, type StorageClient, StorageError } from "@jeswr/storage-client";
import { NamedNodeAs, NamedNodeFrom, OptionalAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { mapConcurrent } from "@/lib/parallel";
import { formUrl } from "../form-url";
import type { FormModel, FormRuntime } from "../runtime";
import {
  type FormResponse,
  type FormsStore,
  ResponsePrivacyError,
  ResponseSaveUncertainError,
} from "./store";

const FORM_CONCURRENCY = 12;
interface Allocation {
  url: string;
  shape: string;
  name?: string;
  etag?: string | null;
}
const CONFORMS_TO = "http://purl.org/dc/terms/conformsTo";
/** Links saved answers to the form they answer, so they can be listed again. */
class Answered extends TermWrapper {
  get form(): string | undefined {
    return OptionalFrom.subjectPredicate(this, CONFORMS_TO, NamedNodeAs.string);
  }
  set form(value: string | undefined) {
    OptionalAs.object(this, CONFORMS_TO, value, NamedNodeFrom.string);
  }
}
function isCreateConflict(error: unknown) {
  return error instanceof StorageError && error.code === "conflict" && error.status === 412;
}

/**
 * The SHACL runtime admits only the members of its own form model, so a form read from a pod loses
 * this app's `editVersion` before every call. Without this, no saved form can be filled in.
 */
function documentRuntime(runtime: FormRuntime): FormRuntime {
  const model = ({ editVersion: _version, ...form }: FormModel): FormModel => form;
  return {
    compileForm: (shapes, shape) => runtime.compileForm(shapes, shape),
    validate: (form, values) => runtime.validate(model(form), values),
    build: (form, subject, values) => runtime.build(model(form), subject, values),
    parse: (form, subject, data) => runtime.parse(model(form), subject, data),
    serialize: (graph) => runtime.serialize(graph),
    formToShapes: (form) => runtime.formToShapes(model(form)),
  };
}

/** Prepared containers come from the host's shared storage/discovery layer. */
export function createPodFormsStore(options: {
  /** The host's authenticated, signal-aware storage client. */
  storage: StorageClient;
  ownerWebId: string;
  formsContainer: string;
  responsesContainer: string;
  runtime: FormRuntime;
  /** Within the user's storage only. The host reader must refuse redirects. */
  readShapes: (shape: string) => ReturnType<StorageClient["readRdf"]>;
  /** Pristine fetch, never session.fetch or an auth wrapper. */
  publicFetch: typeof fetch;
}): FormsStore {
  const { storage, ownerWebId, formsContainer, responsesContainer } = options;
  const runtime = documentRuntime(options.runtime);
  const allocated = new Map<string, Allocation>();
  const responses = new Map<string, Allocation>();
  const verifySolidDestination = createOwnerOnlyDestinationVerifier({
    podRoot: storage.root,
    ownerWebId,
    openStorage: () => storage,
  });
  const publicFetch = createGuardedFetch({
    fetch: options.publicFetch,
    allowLoopback: process.env.NODE_ENV === "development",
  });
  const documentUrl = (shape: string) => {
    const url = formUrl(shape);
    url.hash = "";
    return url.href;
  };
  const isForeign = (shape: string) => !storage.isWithinStorage(documentUrl(shape));
  const readForm = async (shape: string, url: string) => {
    if (!storage.isWithinStorage(url)) {
      const result = await fetchRdf(url, {
        fetch: (input, init) =>
          publicFetch(input, { ...init, credentials: "omit", redirect: "error" }),
      });
      return { ...result, etag: null };
    }
    return options.readShapes(shape);
  };
  const compile = (shape: string, read: Awaited<ReturnType<typeof readForm>>): FormModel => ({
    ...runtime.compileForm(read.dataset, shape),
    shape,
    editVersion: { shape, etag: read.etag },
  });
  const loadForm = async (shape: string) =>
    compile(shape, await readForm(shape, documentUrl(shape)));
  const requireMember = async (url: string, container: string) => {
    const refuse = () => new Error("Only form documents in the forms container can be edited");
    if (!storage.isWithinStorage(url) || isAuxiliaryResource(url)) throw refuse();
    const head = await storage.head(url, { revalidate: true });
    if (head.kind !== "resource" || head.parent !== container || isAuxiliaryResource(url, head))
      throw refuse();
  };
  const requirePrivate = async (verify: () => Promise<boolean>) => {
    try {
      if (await verify()) return;
    } catch {
      // Treat an unavailable access policy as a refusal too.
    }
    throw new ResponsePrivacyError();
  };
  const ownerOnly = async (url: string) =>
    (await checkOwnerOnly({ storage, url, ownerWebId })).private;
  const allocate = async (
    records: Map<string, Allocation>,
    key: string,
    container: string,
    fragment: string,
  ) => {
    const existing = records.get(key);
    if (existing) return existing;
    let allocation: Allocation;
    if (storage.protocol === "solid") {
      // Named Solid creates use an exact conditional PUT.
      const name = `${crypto.randomUUID()}.ttl`;
      const url = new URL(name, container).href;
      allocation = { url, shape: `${url}#${fragment}`, name };
    } else {
      // The SDK verifies the returned resource kind, logical parent and auxiliary status.
      const created = await storage.create(container, null, { contentType: "text/turtle" });
      allocation = { url: created.url, shape: `${created.url}#${fragment}` };
    }
    // Keep the identity across failed reservation checks, writes and readbacks.
    records.set(key, allocation);
    return allocation;
  };
  const write = async (allocation: Allocation, container: string, body: string) => {
    if (allocation.name && allocation.etag === undefined) {
      const created = await storage.create(container, body, {
        name: allocation.name,
        contentType: "text/turtle",
      });
      if (created.url !== allocation.url) throw new Error("Unexpected Solid document address");
      allocation.etag = created.etagSource === "response" ? created.etag : null;
      return;
    }
    if (allocation.etag === undefined) {
      const fresh = await storage.read(allocation.url, {
        maxBytes: 0,
        signal: AbortSignal.timeout(10_000),
      });
      if ((await fresh.bytes()).length || !fresh.etag)
        throw new Error("Couldn't reserve an empty, versioned document");
      allocation.etag = fresh.etag;
    }
    const etag = allocation.etag;
    if (!etag || etag === "*")
      throw new Error("Reload this form before editing; no safe version is available");
    const result = await storage.write(allocation.url, body, {
      contentType: "text/turtle",
      ifMatch: etag,
    });
    // A follow-up HEAD may already name another writer's data.
    allocation.etag = result.etagSource === "response" ? result.etag : null;
  };
  return {
    validate: runtime.validate,
    isForeign,
    loadForm,
    async listForms() {
      const urls: string[] = [];
      for await (const entry of storage.listAll(formsContainer))
        if (entry.kind === "resource") urls.push(entry.url);
      const forms: FormModel[] = [];
      const skipped: string[] = [];
      const loaded = await mapConcurrent(
        urls,
        async (url) => ({ url, form: await loadForm(`${url}#form`).catch(() => undefined) }),
        FORM_CONCURRENCY,
      );
      for (const { url, form } of loaded) {
        if (form) forms.push(form);
        else skipped.push(url);
      }
      return { forms, skipped };
    },
    async saveForm(form) {
      const { editVersion } = form;
      let allocation: Allocation;
      if (editVersion) {
        if (editVersion.shape !== form.shape) throw new Error("Reload this form before editing");
        const url = documentUrl(form.shape);
        await requireMember(url, formsContainer);
        allocation = { url, shape: form.shape, etag: editVersion.etag };
      } else {
        allocation = await allocate(allocated, form.shape, formsContainer, "form");
      }
      const graph = runtime.formToShapes({ ...form, shape: allocation.shape });
      const body = await runtime.serialize(graph);
      let recovering = false;
      try {
        await write(allocation, formsContainer, body);
      } catch (error) {
        if (!allocation.name || !isCreateConflict(error)) throw error;
        await requireMember(allocation.url, formsContainer);
        recovering = true;
      }
      const read = await readForm(allocation.shape, allocation.url);
      if ((recovering && !graph.size) || !isomorphic([...graph], [...read.dataset]))
        throw new Error("The saved form couldn't be confirmed. Reload before editing.");
      if (!editVersion) allocation.etag = read.etag;
      return compile(allocation.shape, read);
    },
    // Answers saved in this pod. Answers in other people's pods need the inbox integration.
    async listResponses(form) {
      const found: FormResponse[] = [];
      for await (const entry of storage.listAll(responsesContainer)) {
        if (entry.kind !== "resource") continue;
        try {
          const { dataset } = await storage.readRdf(entry.url);
          const subject = `${entry.url}#response`;
          if (new Answered(subject, dataset, DataFactory).form !== form.shape) continue;
          found.push({ subject, form: form.shape, values: runtime.parse(form, subject, dataset) });
        } catch (error) {
          // One unreadable document must not hide the other answers, but a list cut short by a lost
          // connection or sign-in must not look complete.
          if (
            error instanceof StorageError &&
            ["network", "unauthenticated", "server", "rate-limited"].includes(error.code)
          )
            throw error;
        }
      }
      return found;
    },
    async submit(form, values) {
      if (!runtime.validate(form, values).valid)
        throw new Error("Review the answers before saving");
      await requirePrivate(() => ownerOnly(responsesContainer));
      const allocation = await allocate(responses, form.shape, responsesContainer, "response");
      await requirePrivate(() =>
        allocation.name ? verifySolidDestination(allocation.url) : ownerOnly(allocation.url),
      );
      const graph = runtime.build(form, allocation.shape, values);
      // Nothing to save stays empty, so the readback below refuses it.
      if (graph.size) new Answered(allocation.shape, graph, DataFactory).form = form.shape;
      const body = await runtime.serialize(graph);
      // An earlier committed write without its own validator needs confirmation.
      if (allocation.etag !== null) {
        try {
          await write(allocation, responsesContainer, body);
        } catch (error) {
          if (
            !(error instanceof StorageError && error.code === "precondition-failed") &&
            !(allocation.name && isCreateConflict(error))
          )
            throw error;
        }
      }
      try {
        const read = await storage.readRdf(allocation.url);
        if (!graph.size || !isomorphic([...graph], [...read.dataset]))
          throw new ResponseSaveUncertainError();
        const response = {
          subject: allocation.shape,
          form: form.shape,
          values: runtime.parse(form, allocation.shape, read.dataset),
        };
        responses.delete(form.shape);
        return response;
      } catch {
        throw new ResponseSaveUncertainError();
      }
    },
  };
}
