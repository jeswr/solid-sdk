// AUTHORED-BY Codex GPT-6
import { newDeck, newSlide } from "@jeswr/solid-slides";
import {
  type Audience,
  type AudienceRole,
  audienceChange,
} from "@/apps/drive/lib/documents/audience";
import { listDocuments } from "@/apps/drive/lib/documents/documents";
import {
  applyToDocuments,
  checkAudienceDocuments,
  folderDocuments,
} from "@/apps/drive/lib/documents/folder-sharing";
import { changeGroupAccess, groupRole } from "@/apps/drive/lib/documents/group-access";
import { placeDocument } from "@/apps/drive/lib/documents/shortcuts";
import { loadSharing } from "@/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "@/apps/drive/lib/sharing/share-adapter";
import { createNotesStore } from "@/apps/notes/lib/model/store";
import { connectSlides } from "@/apps/slides/lib/data/connect";
import { groupDirectory } from "@/shell/groups/client";
import { brief, signal, story } from "./drive-folder-pod";
import { overAcp } from "./forms-pod";

export async function setup(model: "group" | "public" | "acp") {
  const data = await story();
  const { client, folder } = data;
  const session =
    model === "acp" ? { ...data.session, fetch: overAcp(data.session.fetch) } : data.session;
  const group = model === "group" && (await (await groupDirectory(session)).list())[0];
  const audience: Audience = group
    ? { kind: "group", id: group.id, name: group.name }
    : { kind: "public" };
  if (model === "group" && !group) throw new Error("Group missing");
  const access = async (url: string) => {
    const snapshot = await loadSharing(session, url);
    if (audience.kind === "group") return groupRole(snapshot, audience.id);
    return snapshot.state.link === "none" ? null : snapshot.state.link;
  };
  const change = (before: AudienceRole, role: AudienceRole) =>
    audienceChange(audience, before, role);
  async function set(url: string, before: AudienceRole, role: AudienceRole) {
    const edit = change(before, role);
    if (edit.kind === "group") return changeGroupAccess(session, url, edit, signal());
    const adapter = new DriveSharingAdapter(session);
    await adapter.load(url, signal());
    await adapter.setGeneral(url, role ? { mode: "link", role } : { mode: "restricted" });
    return adapter.snapshot(url);
  }
  const check = async (before: AudienceRole, role: AudienceRole) =>
    checkAudienceDocuments(
      session,
      client,
      folder,
      change(before, role),
      await folderDocuments(client, folder),
      signal(),
    );
  const run = async (before: AudienceRole, role: AudienceRole, retry = false) =>
    applyToDocuments(
      session,
      client,
      folder,
      { change: change(before, role), documents: await folderDocuments(client, folder) },
      signal(),
      undefined,
      { retry },
    );
  return { ...data, session, access, audience, change, check, set, run };
}

export async function allApps(data: Awaited<ReturnType<typeof setup>>) {
  const { session, client, folder } = data;
  const book = (await listDocuments(client)).items.find((item) => item.app === "sheets");
  if (!book) throw new Error("Missing workbook");
  const store = createNotesStore({
    webId: session.webId,
    fetch: session.fetch,
    podRoot: session.storageUrl,
  });
  const image = await store.uploadImage(new Blob(["data"], { type: "image/png" }));
  const note = await store.create({ title: "Patio", body: `<p><img src="${image}"></p>` });
  const repository = await connectSlides(session);
  const saved = await repository.create(newDeck("Deck", new Date()));
  const deck = saved.url;
  const picture = await repository.uploadImage(
    new Blob(["image"], { type: "image/png" }),
    "plot.png",
    deck,
  );
  await repository.save(saved, {
    ...saved.deck,
    slides: [{ ...newSlide("slide"), image: picture }],
  });
  const documents = [brief, book.url, note.url, deck];
  for (const url of documents) await placeDocument(client, folder, { url });
  return { documents, image, picture, deck, note, store, book, repository };
}
