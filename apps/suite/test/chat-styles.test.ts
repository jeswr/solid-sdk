// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MessageText } from "../src/apps/chat/components/message-text";
import { h, mount } from "./drive-ui-dom";

const styled = async (node: Parameters<typeof mount>[0]) => {
  const view = await mount(node);
  const css = document.createElement("style");
  // The suite's reset, then Chat's own rules.
  css.textContent = `ol, ul, menu { list-style: none; }\n${readFileSync(new URL("../src/apps/chat/components/chat.css", import.meta.url), "utf8")}`;
  view.host.append(css);
  return view.host;
};

it("shows a list's bullets and numbers", async () => {
  const host = await styled(h(MessageText, { text: "- Bread\n- Milk\n\n1. First\n2. Second" }));
  const marker = (tag: string) => {
    const style = getComputedStyle(host.querySelector(tag) as Element);
    return style.listStyleType || style.listStyle;
  };
  expect(marker("ul")).toBe("disc");
  expect(marker("ol")).toBe("decimal");
});

it("lines up every small avatar in a room's heading, one's own included", async () => {
  const host = await styled(
    h("ul", { className: "chat-members" }, h("li", null, h("span", { className: "chat-avatar" }))),
  );
  expect(getComputedStyle(host.querySelector("li") as Element).display).toBe("flex");
});
