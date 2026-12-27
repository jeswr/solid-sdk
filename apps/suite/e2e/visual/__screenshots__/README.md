<!-- AUTHORED-BY Claude Opus 5.5 -->
# DS-13 visual baselines

Baselines for the two corner projects, `375-light` and `1280-dark`, written by
`e2e/visual/components.visual.spec.ts` through `playwright.visual.config.ts`. The other four
width and theme projects run the same pages for the axe check only (all six would be ~48 MB).

They are rendered in the Playwright container image that the gate compares them in (headless
Chromium of the pinned Playwright, the suite's self-hosted fonts, `en-GB`, UTC, a fixed clock).
Another machine draws them slightly differently, also a Linux one with another Chromium build, so
never commit pictures made on your own.

- Check: the gate's `suite-visual` job, nightly and on pull requests that change `suite-ui`, its
  fixture pages or Settings. It fails on a difference above 0.1% of pixels or any serious axe
  violation. `pnpm test:visual` runs the same here; expect false differences outside that image.
- Refresh after an intended visual change: run the
  [visual-baselines workflow](../../../../../.github/workflows/visual-baselines.yml) on your branch,
  take the pictures it pushes to `visual-baselines/<branch>` with the two commands at the top of
  that file, and look through what changed before you commit them.
