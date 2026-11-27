# Reel Maker multi-track timeline

## Empty timeline audio/video selection and Media Library hardening (2026-11-27)

On an empty Reel Maker timeline, the `Main video` lane exposes **Upload Video / Audio** (which opens the direct device upload flow and **Video Import Mode** modal for videos, or routes uploaded audio/images to the appropriate track) and **Choose Media** (which opens the account Media Library picker with audio, video, and image selection enabled). Picking or uploading an audio file from this starter flow automatically routes it to an unlocked audio track and sets `Main video` to `audio_only` mode instead of throwing `"Media is not compatible with the video track."`; picking or uploading a video with audio populates both the video track and a companion voice clip on the audio track. Strict track compatibility and track-scoped `<input accept>` filters remain enforced when adding media to a specific track via `+` or **Change Background**.

Related hardening in this update:
- `TimelineMediaPicker` uses reactive local override state + parent callback for favorite toggles instead of mutating props in place, and refreshes parent `userMediaLibrary` on upload/favorite/delete.
- `caption-maker` checks locked-track references for all matching `fileUrl` items before calling `DELETE /api/caption-maker/media`, surfaces thumbnail picker deletion failures, and gates library pre-fetching on an authenticated session.
- `GET/PATCH/DELETE /api/caption-maker/media` removes `.owner.json` auto-claiming, rejects `PATCH` outside `caption-maker/asset_*`, preserves original file extensions when renaming titles containing dots, excludes `asset_preview_*` from the D1 cloud query, and propagates `deletePrivateMedia` errors rather than leaving orphaned cloud backups.

Verification (2026-11-28):
- **PASS** `npm run typecheck`, `npm run lint` (0 errors), `npm run build` (59/59 routes), and 9/9 isolated API/timeline integration assertions (`GET`/`PATCH`/`DELETE /api/caption-maker/media`, timeline audio/video routing, locked-track pre-check).
- **PASS** End-to-end browser tests on `/reel-maker`, `/media-library`, `/clipping-studio?tab=media|export`, and `/auto-cut` across desktop (`1280×800`), mobile (`375×812`), and dark/light themes: verified real `.mp3` upload via `Choose Media` on empty `Main video`, real `.mp4` upload via `Upload Video / Audio` + `Video Import Mode`, choosing existing `.mp3` from library, reactive favorite toggle, dot-containing rename persistence, and clean deletion.
- **NOT RUN** Signed-out `/reel-maker` network check, full Remotion MP4 export via browser, and Linux container render.

## Audio Only background picker (2026-11-18)

On Caption Maker's Audio Only main video track, **Change Background** opens the
media picker with available images and videos. Select one or use the upload
button. The replacement keeps the background clips in place and mutes their
audio. A shorter replacement video loops, and the existing voice and caption
clips keep their timing. The timeline uses its existing commit and undo path.

- **PASS** TypeScript, ESLint for `ProfessionalTimeline.tsx`, and a timeline
  validation check for image and video replacement, short video looping, voice
  and caption preservation, and rejection of audio assets and locked tracks.
- **FAIL** The production build stopped when the Turbopack CSS loader subprocess
  exited while processing `theme.css`.
- **NOT RUN** Browser picker selection, device upload, cancel, keyboard,
  responsive layout, theme, undo, preview, save/reopen, and export checks.

## Earlier timeline verification

Thumbnail cover follow-up: [cover behavior and tests](thumbnail-cover.md).
This optional pre-playback poster is independent of source clip timing and
does not become a draggable clip or ripple-edit target.

Current audit (2026-11-02): [QA/QC evidence](qa-qc-2026-11-01.md) supersedes
historical pending notes below for the explicitly executed cases. Browser
checks cover real muted hover decoding, clip controls, caption editing,
keyframes, cross-track moves, dialog focus, retry and drag cancellation.
Responsive component fixtures passed at 375–1440px in both themes. Actual
advanced MP4 pixels/audio were measured. Authenticated cloud/provider flows
remain blocked; do not interpret fixtures as live save/export E2E coverage.

Thumbnail follow-up (2026-10-31): video strips are viewport-bounded and zoom
responsive; cached samples adapt from 4 to 24 with explicit timestamps. A muted
hover player decodes requested source positions. Loading/failure/retry states
and existing labels/durations are retained. Thumbnail, real-media/cache/access
and scrubbing tests pass; actual browser hover/zoom/retry/touch QA remains pending.
See [the thumbnail guide](timeline-thumbnails.md).

Motion follow-up (2026-10-31): optional per-clip transforms, opacity/effect
keyframes, easing/Bezier curves, animation velocity, copy/paste and five presets
are connected to the shared scene. Model/markup, phase continuity and JSON tests
pass, as do all 63 main tests. New browser and measured movie verification remain
pending. Animation-speed ramps do not retime video/audio. See
[motion scope and verification](timeline-motion.md).

Caption follow-up (2026-10-31): words are editable within caption clips, with
source-time boundary handles, active speech highlighting and shared Transcript
data. Existing sync/effects flows are reachable from the toolbar. New caption
model/markup, import and motion/highlight regression checks pass. Browser,
provider-call and fresh movie verification remain pending. See
[caption details](timeline-caption-editing.md); earlier browser proofs below do
not cover these additions.

## Audio update — 2026-10-31

Implemented: real waveforms on audio-bearing video clips; selected-clip volume
and independent audio fade handles; source-relative gain keyframes; track solo;
the existing speech-ducking toggle; linked, non-destructive audio detachment and
explicit source-video resync. Split/copy operations remap detached references.
Audio evaluation is shared by Player and Remotion. See
[the audio guide](timeline-audio-editing.md) for controls, schema and limitations.

PASS for this update: typecheck, `test:timeline-audio`, `test:timeline-advanced`,
timeline scrubbing tests, and `test:timeline` (real sine/silence peaks, media
preview/cache/access checks and independent Saved Reels retention).
The 63-test main suite, project import roundtrip and timeline QA regressions also
passed during this update. New shared audio modules and controls are lint-clean.
Browser listening, pointer/touch/keyboard handle checks, undo/reopen of automation
and a fresh measured keyframe/solo export are PENDING. The older completed
verification below is historical and must not be used as proof for those paths.
No application server was started/restarted or production deployment performed.

The editor is in the footer of `/reel-maker` (the existing `/caption-maker` bookmark still redirects there). Antigravity's commits contained source trimming and clip-review/library controls, but no existing multi-track composition to move. The implementation reuses CaptionProject, the caption renderer, Saved Reels retention, existing uploads and Remotion export.

## Editing

- Default tracks remain visible in an empty project. Existing single-source projects are adapted for display and keep their original playback/export behavior until a timeline edit enables composition mode. The original simple trim view remains available on those projects.
- Video, intro/outro, overlay, voice, music, text and caption tracks support names, layer order, adjustable height, lock, visibility and mute controls where applicable. Upper visual layers render in front.
- Drag to move, use the edges to trim, double-click for the inspector. Ctrl/Cmd-click selects multiple clips. Linked voice and captions move, trim, split, copy and delete together. Group/Ungroup makes that relationship explicit for other selections.
- Space plays/pauses, S splits at the playhead, Delete removes, Ctrl/Cmd+C/X/V copies/cuts/pastes, Ctrl/Cmd+D duplicates, Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z redoes. Arrow keys step one frame. Locked tracks and invalid source ranges are rejected.
- The ruler supports dragging to seek, markers, snapping, zoom and Fit. Resize the timeline by dragging its top separator. The toolbar and canvas scroll independently on narrow screens.
- Media thumbnails and waveforms are generated from the actual files with FFmpeg and cached. PCM processing uses bounded peak buckets, not a full-file browser decode. Silence stays flat. Uploaded media and shipped BGM are authorized before preview generation.
- The inspector includes source preview, placement/source bounds, duration, volume, mute/loop, fades, transitions and text/font/color/position controls. Cut, fade, cross dissolve, slide and zoom are implemented. Cross dissolve requires a matching overlap. Unsupported speed changes are not offered.
- New uploads remain reusable source media; add them using the timeline Media shelf or drag them onto a compatible track. Existing captions remain editable in the left Transcript panel. Source media is immutable.

## Preview, export and persistence

One validated timeline plan maps source bounds, gaps, layers, audio, caption words and existing sound-effect cues. The same Remotion scene runs in Player and the existing server renderer. Explicit seek revisions prevent playback reports from seeking themselves back into Player. User edits are recorded once outside React state-updater functions, fixing duplicate undo entries under Strict Mode.

Advanced exports use Remotion. The legacy FFmpeg and single-source Remotion endpoints reject advanced payloads instead of exporting a partial composition. Single-source integrations remain available. Output edits invalidate stale exports. Media authorization, private backup/restore, cancellable storage tasks and existing cover merging remain in the render path. A scoped loopback server streams only the authorized files for that render, with range support and cleanup.

Saved Reels retains the complete timeline and independent media copies. Its playback and duration calculation understand composed projects. Global voice/music source controls remain connected, and replacing a spoken source retains the previous source's manually edited caption snapshot. The QA demo is an independent copy; the user's existing reel was not modified.

## Verification completed

- `npm run build`: passed, including TypeScript and 49 generated pages.
- `npx tsx tests/professional_timeline.test.ts`: linked edits, group operations, locked tracks, source limits, overlap validation, captions, source replacement/mixer compatibility, real waveforms/thumbnails, cache, authorization, cancellation and independent retention.
- `npx tsx tests/professional_timeline.test.ts --render`: real rendered gaps, red/blue sequencing, text pixels, cross-dissolve pixels, audio stream/duration and measured audio fades.
- `npx tsx tests/caption_remotion_render.test.ts`: legacy phrase and solo caption renders, including active/pause/active highlight frames.
- Existing Saved Reels, clip-review concurrency, unified Studio, voice/background upload, caption-sync, storage and private-media suites passed.
- Targeted ESLint for the new timeline modules and `git diff --check` passed. The broader Reel Maker lint check has zero errors and retains existing unused-symbol/dependency warnings. Three synchronous effect updates found during that check now use cancellable scheduled initialization/status updates.
- Browser: empty layout; adding a text track/clip; inspector and track settings; repeated playback loops; split 4→8 clips, undo 8→4, redo 4→8, final undo; independent save/reopen; authenticated export success and saved output; 390×844 mobile layout; resizing and Fit. Temporary viewport override was reset.

Desktop proof: `storage/professional-timeline-verified.png`. Mobile proof: `storage/professional-timeline-mobile.png`.

Windows rendering now uses the installed Chrome when available and the matching Remotion compositor/FFmpeg package. The existing postinstall patch also aligns the OffthreadVideo proxy's IPv4 host; Linux keeps its normal native package and configured Chromium path. A Linux container render was not executed in this Windows session.

No production deployment was performed for this implementation. Existing live data/configuration was not changed. Passing these checks is evidence for the tested paths, not a guarantee of every possible media/codec combination.
