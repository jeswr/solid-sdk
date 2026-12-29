// AUTHORED-BY Claude Opus 5.6
import type { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

type Results = Awaited<ReturnType<AxeBuilder["analyze"]>>;
/**
 * axe asks for all the text inside a control in its name. A role or template choice is named by its
 * title alone, which is what people see as its label and say to it, and its explanation is the
 * description (`aria-describedby`). Only those two kinds of choice are left out, by this one rule.
 */
const TITLED = /class="su-role-option"|data-template-choice=/;

export function seriousViolations({ violations }: Results) {
  return violations
    .map((violation) =>
      violation.id === "label-content-name-mismatch"
        ? { ...violation, nodes: violation.nodes.filter(({ html }) => !TITLED.test(html)) }
        : violation,
    )
    .filter(
      ({ impact, nodes }) => nodes.length > 0 && (impact === "serious" || impact === "critical"),
    );
}

/** Colour contrast can only be measured once a tooltip or panel has finished fading in. */
export async function fadedIn(page: Page) {
  await page.evaluate(async () => {
    // One fade can start as another ends, so look again until two frames pass without any.
    for (;;) {
      await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
      const running = document
        .getAnimations()
        .filter(
          ({ effect, playState }) =>
            playState === "running" && effect?.getComputedTiming().endTime !== Infinity,
        );
      if (!running.length) return;
      await Promise.allSettled(running.map((animation) => animation.finished));
    }
  });
}
