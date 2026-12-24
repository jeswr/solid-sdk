// AUTHORED-BY Claude Opus 5.6
// Direct chats made on an ACP server while Chat still wrote rules of the other kind: they are put
// right the next time their owner opens Chat. The test writes such rules itself, so it runs only
// where a server reads ACP; elsewhere they are the right ones.
import { createHash } from "node:crypto";
import { decodeRef } from "../../src/lib/refs";
import {
  expect,
  newContext,
  pageErrors,
  requestsAs,
  settled,
  signedIn,
  signIn,
  test,
} from "./people";

test.skip(!/^acp/.test(process.env.SUITE_CSS_ACCESS ?? ""), "writes rules for an ACP server");

/** The rules Chat wrote for `folder`, whatever its pod's kind: `writer` posts in it. */
const oldRules = (folder: string, owner: string, member: string, writer?: string) => {
  const rule = (name: string, agent: string, modes: string) =>
    `<#${name}> a acl:Authorization; acl:agent <${agent}>; acl:accessTo <${folder}>;
       acl:default <${folder}>; acl:mode ${modes}.`;
  return `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
    ${rule("owner", owner, "acl:Read, acl:Write, acl:Control")}
    ${rule("members", member, "acl:Read")}
    ${writer ? rule("writer", writer, "acl:Read, acl:Write") : ""}`;
};

test("a direct chat made earlier opens for the other person once its owner is back", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const [alice, bob] = await Promise.all([signedIn(browser, "Alice"), signedIn(browser, "Bob")]);
  try {
    const page = await alice.context.newPage();
    await page.goto("/chat/new");
    const form = page.getByRole("dialog");
    await form.getByRole("combobox").fill(bob.person.webId);
    await form.getByRole("button", { name: "Add person" }).click();
    await form.getByRole("button", { name: "Start direct message" }).click();
    const message = page.getByRole("textbox", { name: "Message", exact: true });
    const open = page.getByRole("button", { name: "Open conversation" });
    await expect(open.or(message).first()).toBeVisible();
    if (await open.isVisible()) await open.click();
    await message.fill("Alice: the kettle is on");
    await message.press("Enter");
    await expect(page.getByRole("log", { name: "Messages" })).toContainText("the kettle is on");
    await settled(page);
    const room = decodeRef(new URL(page.url()).pathname.split("/").at(-1) as string);
    await page.close();

    const owner = alice.person.webId;
    const member = bob.person.webId;
    const folders: [string, string?][] = [[room]];
    for (const person of [owner, member]) {
      const name = createHash("sha256").update(person).digest("hex").slice(0, 32);
      folders.push([`${room}members/${name}/`, person]);
    }
    const written = folders.map(([folder, writer]) => ({
      method: "PUT",
      url: `${folder}.acr`,
      body: oldRules(folder, owner, member, writer),
    }));
    expect(await requestsAs(browser, alice.person, written)).toEqual([]);
    const reading = [{ method: "GET", url: `${room}index.ttl` }];
    expect(await requestsAs(browser, bob.person, reading)).toHaveLength(1);

    // A browser that knows nothing of the chat yet, as after an update of the suite.
    const later = await newContext(browser);
    const again = await later.newPage();
    await signIn(again, alice.person);
    await again.goto("/chat");
    await expect(
      again.getByRole("navigation", { name: "Conversations" }).getByRole("link", {
        name: new RegExp(bob.person.name),
      }),
    ).toBeVisible();
    await settled(again);
    await later.close();

    expect(await requestsAs(browser, bob.person, reading)).toEqual([]);
    const url = `${folders[2]?.[0]}`;
    expect(await requestsAs(browser, bob.person, [{ method: "GET", url }])).toEqual([]);
  } finally {
    await alice.close();
    await bob.close();
  }
  expect(pageErrors.splice(0)).toEqual([]);
});
