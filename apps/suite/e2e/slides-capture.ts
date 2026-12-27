// AUTHORED-BY GPT-6.3 Astra
import { type Page, test } from "@playwright/test";

/** Review the editor at each width and theme without writing into the spec directory. */
export async function capture(page: Page, name: string) {
  if (!process.env.SLIDES_SCREENSHOTS) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const {
    name: project,
    use: { colorScheme },
  } = test.info().project;
  const save = async (prefix: string) => {
    await page.screenshot({
      path: `../../artifacts/slides-check/${prefix}-${name}.png`,
      animations: "disabled",
    });
  };
  await save(project);
  if (colorScheme === "light") {
    try {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await save(project.replace(/-light$/, "-dark"));
    } finally {
      await page.emulateMedia({ colorScheme });
    }
  }
}
