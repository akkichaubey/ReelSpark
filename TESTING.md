# ReelSpark verification

## Local build checks

```bash
npm run typecheck
npm run lint
npm run build
```

The Linux CI workflow builds the production image, checks the Node runtime,
audits production dependencies, and runs the Hindi-captioned render smoke
check. The standalone regression and browser suites were removed.

## Historical QA

### Reel Maker audio/video selection, Media API & Studio routing — 2026-11-27

- **PASS** `npm run typecheck` (`tsc --noEmit`): 0 errors.
- **PASS** `npm run lint` (`eslint`): 0 errors, 190 pre-existing warnings (`0` warnings/errors in modified files except pre-existing warnings in `caption-maker/page.tsx` and `AutoCutStudio.tsx`).
- **PASS** `npm run build` (`next build`): Turbopack build compiled in 39.8s, TypeScript finished in 22.3s, 59/59 static pages generated (`theme.css` build passes on Next `16.4.6`).
- **PASS** Timeline routing & Media API regression script (`verify-fixes.ts`): audio routing from empty `Main video` to `audio` track + `audio_only` video mode, linked video+audio placement, locked-track `removeReelMedia` pre-check, and dot-containing rename extension preservation.
- **PASS (partial UI)** Live browser check on `http://localhost:3000/reel-maker` (signed-in `Test User` at `1280×800`): verified `Upload Video / Audio` and `Choose Media` controls on empty `Main video`, verified `TimelineMediaPicker` opens as `"Choose or Upload Video, Audio, or Image"` with `All`, `Favorites`, `Videos`, `Images`, `Audio` filters and closes cleanly with zero console errors.
- **NOT RUN** Signed-out `/reel-maker` network check, end-to-end device file upload/render via browser, responsive `375px`/light-theme browser pass, and Linux container build (`Dockerfile` / `verify:linux-render`).

### Planner — 2026-11-18

- **PASS** TypeScript, ESLint for the page and sidebar, and rendered fixture
  checks for all 28 slots and seven topics in both layouts, the IST label,
  platform source links, and the sidebar route.
- **FAIL** The production build stopped in the Turbopack CSS loader while
  processing `theme.css`. The retry outside the sandbox hit the same error.
- **NOT RUN** Live browser navigation, responsive rendering, light/dark themes,
  and sidebar regressions across other modules.

- [QA/QC checklist](QA_QC_CHECKLIST.md)
- [Application regression report](docs/qa-qc-2026-11-01.md)
- [Auto Cut verification](docs/AUTO_CUT_QA_2026-11-04.md)
- [Professional timeline verification](docs/professional-timeline-verification.md)
- [Storage lifecycle coverage](STORAGE_LIFECYCLE.md)
