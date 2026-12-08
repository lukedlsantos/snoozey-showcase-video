---
name: snoozey-showcase-video
description: Make a cinematic showcase film of a finished website (the real site in a browser frame on a dark stage, slow 3D camera moves, one calm cursor, a phone shot, grain and fades), delivered as 4K 60 fps plus a 1080p copy. Use when someone asks for a showcase video, a cinematic video of the site, a video for the portfolio, to show off this website, or wants a finished build shown as a film for a client, an application or social. Not for screen-recorded walkthroughs with a voiceover, the design skill's motion-capture of references or concepts, or editing reels.
---

# Showcase video

This skill turns a finished website into a short film of about a minute. The site is shown in a browser window on a dark stage, with slow camera moves, one calm cursor, a phone shot and a fade out. Every frame is a real capture of the page, taken on Chrome's virtual clock, so scrolling is perfectly smooth and the site's own animations run at their real speed.

`<skill>` below means the folder that holds this SKILL.md. All site-specific choices live in one file, `showcase.config.json`. The scripts never change per site.

## Rules

Keep these unless the person you are making the film for asks otherwise.

**Quality**
- Deliver 4K (3840x2160) at 60 fps, plus a 1080p copy scaled down from the 4K with lanczos, for sharing.
- Capture the site at 3x pixel ratio. `Page.captureScreenshot` ignores puppeteer's pixel ratio, so `capture.mjs` sends `Emulation.setDeviceMetricsOverride` with `deviceScaleFactor: 3` on the session that captures.
- Every video frame is its own capture on Chrome's virtual clock. No frame repeats and none is skipped. Frames sit on an exact 1/60 s grid and are picked by nearest time. Picking by floor with rounded times makes the film judder.

**Motion**
- Scroll slowly: about 3 s per page with a sine ease. A 2 s cubic scroll feels too fast.
- The cursor makes one smooth glide to its target, then stays still. It never wobbles or wanders. Over a link or card it shows a hand.
- After the cursor lands, hold on that element for about 3.5 s.
- Site animations (pulses, marquees, loaders) run at the site's real speed. Under the virtual clock, CSS and Web animations follow wall-clock time and run several times too fast, so `capture.mjs` sets each one's `currentTime` from `performance.now()` on every frame. Check one pulse or marquee period against the live site.
- Start the phone shot after the loader has finished.

**Content**
- Use the site's latest copy. If a section changed, record and capture again.
- Hide the review tool. `.rv-layer`, `.rv-panel` and `.rv-toggle` are always hidden; add anything else to `hide`.
- Blur prices unless you are told to show them (`blur` in the config).

**Look and shot list (about 61 s).** The stage is dark, with a slow warm glow in the site's accent colour, a vignette and moving grain. The browser window has the three window dots. Shots crossfade over 0.5 s, and the film fades in from black and out to black.
1. Hero, about 0-9 s: fade in, slow push in.
2. Scroll into the next sections, glide to one card and hold, about 9-21 s.
3. The site's signature section, following its effect, about 21-34 s.
4. A side angle on a feature, then a push into a second hover, about 34-45 s.
5. The phone, over a blurred ghost of the desktop, about 44-51 s.
6. The closing section and footer: push in, then fade out, about 50-61 s.

Fit the times to the site's sections, but keep the rhythm. Without a `shots` list the scripts build a default edit in this shape from your `sections` and `hovers`. Write your own `shots` when you want beat 3 to follow an effect or beat 4 to cut to a side angle.

## Steps

1. **Set up.** Make a working folder in the project, for example `showcase/`, and copy `<skill>/showcase.config.example.json` into it as `showcase.config.json`. Run every script from that folder; they read and write files there. Name the outputs `<site>-cinematic-v<N>-4k.mp4` and `-1080p.mp4`, and keep every earlier version.
2. **Serve the build.** Run `node <skill>/scripts/serve.mjs <site root> 8765` and point `url` at `http://127.0.0.1:8765/`. Don't use python's http.server; parallel captures choke it.
3. **Write the config.** Fill in `sections` (the order the take scrolls through, with scroll and hold times), `hovers` (each cursor glide, timed to land inside a section's hold), `blur`, `hide`, `accent` and, if the site has a signature effect, `watch`. The schema is in `references/config.md`. Check it with `node <skill>/scripts/validate-config.mjs`; it warns when a hover is not inside a hold.
4. **Record the take.** Run `node <skill>/scripts/record.mjs`. It writes `take/desk.json` with the measured scroll keyframes, the hover rects and the logs. Read its warnings: a missing selector means the take holds where it is.
5. **Set the edit.** Leave `shots` out for the default edit, or print it with `node <skill>/scripts/validate-config.mjs --shots`, paste it into the config and adjust it. Then run `node <skill>/scripts/render.mjs needr`, which writes `vt-need.json`.
6. **Capture.** Run `sh <skill>/scripts/capture-all.sh` (optionally `[parts] [seconds-per-part]`, default 4 and 15). The desktop parts and the phone run in parallel and write `vt/`. If one part stalls in the intro, re-run it alone with the command the script prints.
7. **Preview.** Run `node <skill>/scripts/render.mjs preview [times…]`. It makes one contact sheet, `preview-sheet.jpg`. Read the sheet first, and open single frames only where something looks off. Screenshots are expensive to look at.
8. **Render.** Run `NAME=<site>-cinematic-v<N> node <skill>/scripts/render.mjs full` in the background with a long timeout (two hours). It writes the 4K file and then the 1080p copy (`scale=1920:1080:flags=lanczos`, `-crf 18 -preset slow`).
9. **Check before showing it.**
   - No repeated frames in the scroll parts.
   - One animation period matches the live site.
   - The cursor is still during each hold, and shows a hand over the hovered element.
   - The phone opens past its loader.
   - Prices are blurred and the review tool is hidden.

Then hand over the 1080p copy with links to both files, and explain any change in plain words. Note the version wherever the project keeps its handoff notes. Don't send the film to the client yourself unless you were asked to.

For building the site itself, see `snoozey-design`. `references/pipeline.md` explains the data flow, the method, and the problems already solved.

## Needs

- **Node 18 or newer.**
- **The kit's QA harness** at `<skill>/lib/qa/`. Run `npm install` in that folder once (it installs puppeteer-core and pngjs from the shipped `package.json`).
- **Chrome or chrome-headless-shell.** The harness uses `CHROME_PATH` when it is set, and the system Chrome otherwise.
- **ffmpeg** for the `full` render. Set `FFMPEG=/path/to/ffmpeg` if it is not on your PATH.
- **Python 3 with Pillow** (`python3 -m pip install Pillow`), only for the preview contact sheet. Optional: skip `preview` and look at frames in `preview/` instead.

Every script prints its usage with `--help`, and `record.mjs --check` and `render.mjs --check` check the config without opening a browser.
