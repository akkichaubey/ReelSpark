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

### Reel Maker audio/video selection, Media API & Studio routing — 2026-11-28

- **PASS** Isolated API & timeline integration tests (`integration-tests.ts`, 9/9 assertions): anonymous 401 guard, cross-account 403 isolation without `.owner.json` auto-claiming, `PATCH` scope guard outside `caption-maker/asset_*`, `asset_preview_*` exclusion, dot-containing rename (`Clip v1.2` -> `Intro v1.2.mp4`) staying listed on `GET`, slash rename 400 rejection, `DELETE` removal, audio/video timeline routing, and locked-track `removeReelMedia` pre-check.
- **PASS** End-to-end browser verification on `http://localhost:3000` (signed-in `Test User` across desktop `1280×800` and mobile `375×812`, dark & light modes):
  - `/reel-maker`: uploaded synthetic `.mp3` audio via `Choose Media` on empty `Main video` (routed to `Main audio / Voice`, `Main video` switched to `Audio Only Active`, zero compatibility error); uploaded synthetic `.mp4` video via `Upload Video / Audio` -> `Video Import Mode` -> `1. Video + Original Audio` (placed on both `Main video` and `Main audio / Voice`); toggled favorite star reactively (`Favorites (1)` -> `Favorites (2)`); selected existing `.mp3` from `Choose Media` onto timeline without error; tested dark/light theme switching and `375×812` mobile viewport.
  - `/media-library`: renamed `test-clip.mp4` to `Clip v1.2`, reloaded to confirm `Clip v1.2.mp4` remained visible, and deleted test assets via the delete confirmation modal.
  - `/clipping-studio?tab=media`, `/clipping-studio?tab=export`, `/auto-cut`: verified non-blank Studio shell rendering (`AI Auto Cut`, `AI Moments`, `Timeline & Clips`).
- **PASS** `npm run typecheck`, `npm run lint` (0 errors, 190 warnings), and `npm run build` (`next build`, 59/59 routes).
- **NOT RUN** Signed-out `/reel-maker` network check, full Remotion MP4 export via browser, and Linux container build (`Dockerfile` / `verify:linux-render`).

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
