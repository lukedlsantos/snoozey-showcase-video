# Showcase video pipeline

## Data flow

```
showcase.config.json ─┬─> record.mjs ──> take/desk.json      live take: scroll keyframes K, hover rects, logs
                      │   plan.mjs                            planned cursor path (take time), from hovers + rects
                      ├─> render.mjs needr ──> vt-need.json   every capture the edit needs: {k: 1/60 s frame, o: take time}
                      ├─> capture.mjs (N desk parts + phone) ──> vt/full<i>.json, vt/phone.json + frames (DPR 3)
                      └─> render.mjs preview|full ──> preview-sheet.jpg | frames/ ──> <NAME>-4k.mp4, <NAME>-1080p.mp4
```

Three clocks are in play:

- **Take time** (`o`): the choreography. The scroll keyframes and the cursor path are written in take time. `record.mjs` plays the take once in real time to measure where everything is.
- **Capture time** (`k / 60`): time since the capture page navigated, on Chrome's virtual clock. The site's own animations and loaders run on this clock.
- **Video time** (`v`): the film. Each shot maps video time to capture time as `v + O`, and to take time through its `r` map plus `ro`.

The take time only drives the scroll and the mouse. That's why slow motion is baked into the scroll rather than into the frames, and why scroll-driven effects (ScrollTrigger and the like) still look right. The capture time stays on the 1/60 s grid, so each video frame is exactly one fresh capture.

When two desktop shots overlap for a crossfade, their capture frames must not collide. Keep each shot's `O` more than the 0.5 s crossfade above the previous shot's. `render.mjs needr` warns when two shots ask for the same frame at different take times.

## What changes per site

Only `showcase.config.json` (see `config.md`):

- `sections`: the scroll path. The take measures each selector's position once the loader is gone and turns the list into keyframes `K` of `[time, scrollY, ease]`.
- `hovers`: the cursor glides. Each rect is measured when its glide starts, so time each hover to land inside a hold.
- `blur`, `hide`, `accent`, `watch`, `phone`: blurred prices, hidden elements, the stage glow, the element a shot can follow, the phone timing.
- `shots`: the edit, when the default edit doesn't fit.

Everything else is the same for every site: the virtual clock, animation sync, DPR 3, the 1/60 grid, nearest pick, the stage, the camera and the encode.

## The method

- **Warm cache, then a fresh page.** Each capture process loads the site once in a warm page and scrolls through it, so images are cached. Then it creates the capture page, sets the metrics override and the paused virtual clock, and navigates.
- **Step the clock one frame at a time.** Before each 1/60 s step, set the scroll (through Lenis when the site has it, since `window.lenis` is caught on construction) and dispatch the planned mouse position for that frame's take time. Frames between needed captures are stepped through without capturing, so the page sees a continuous timeline.
- **Animations at real speed.** An rAF loop sets every running animation's `currentTime` from `performance.now()`. It never pauses them, skips animations the page paused itself, and pins finished ones to their end.
- **Always a fresh paint.** A 2 px fixed dot changes colour every frame, so Chrome redraws even when nothing else moved.
- **Nearest pick.** The render looks up each video frame's capture time and picks the nearest captured frame, never the floor.
- **Stage at 2x.** `stage.html` is 1920x1080 rendered at deviceScaleFactor 2, so each stage screenshot is 3840x2160. The camera is a CSS 3D transform on the window or phone. Grain, vignette, glow and fades are layers on the stage.
- **Encode.** libx264, CRF 16, yuv420p, faststart, 60 fps for the 4K. The 1080p copy is scaled from the 4K with lanczos at CRF 18.

## Problems already solved

- **Soft video:** CDP screenshots ignored puppeteer's pixel ratio, so frames came out 1440 px wide. Set the metrics override on the capture session.
- **Judder (about 20 fps):** frames were picked by floor with times rounded to 4 decimals, so every third frame repeated and the next was skipped. Use nearest pick on an exact 1/60 grid.
- **Pulses several times too fast:** the document timeline runs on wall-clock time under the virtual clock. Sync `currentTime` to `performance.now()`.
- **captureScreenshot hangs:** caused by calling `pause()` on animations, or setting `currentTime` with a pause, during load. Only set `currentTime`, skip animations the page paused itself, and pin finished ones to their end.
- **Stale frames:** the virtual clock only draws on 1/60 s steps, and an unchanged page may not redraw. The 2 px dot changes every frame.
- **Page stuck in the intro:** a page navigated from about:blank under the virtual clock stays in its intro. Load a warm page first, then create the capture page with emulation set.
- **Blank frames with a clip:** clips are document-relative. Don't clip; the override sets the size.
- **Navigation timeouts in parallel:** python's http.server chokes. Use `serve.mjs`.
- **An intro stall under parallel load:** re-run that part alone (`capture.mjs desk <part> <from> <to>`).
- **Capture processes that never exit:** after `browser.close()`, leftover sockets could keep node alive when parts ran in parallel, so `capture-all.sh` waited forever. The scripts exit explicitly.
- **Background render killed at 10 minutes:** run it with a two-hour timeout, or run ffmpeg on its own afterwards.
