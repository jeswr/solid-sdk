// AUTHORED-BY Claude Opus 5.6
import { type FileApp, useHandFile } from "../../src/lib/handed-file";
import { click, h, mount } from "../drive-ui-dom";

/** Hands a file over the way Connect does. */
export async function handOver(app: FileApp, file: File) {
  function Give() {
    const hand = useHandFile();
    return h("button", { onClick: () => hand(app, file) });
  }
  const given = await mount(h(Give));
  await click(given.host.querySelector("button") as Element);
  await given.unmount();
}
