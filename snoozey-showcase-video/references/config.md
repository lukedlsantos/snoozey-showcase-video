# showcase.config.json

Every script reads `./showcase.config.json` from the folder you run it in, or the file named by `CONFIG`. `URL` in the environment overrides `url`. Check a file with `node <skill>/scripts/validate-config.mjs [file]`; it exits 1 with a list of problems, and prints warnings for things that work but look wrong. Start from `<skill>/showcase.config.example.json`.

Times are in seconds. "Take time" is the choreography clock (0 = navigation in the live take). "Video time" is the film.

## Top level

| Key | Default | What it is |
|---|---|---|
| `url` | none | The page to film. A local build served by `serve.mjs` is best. Required here or in `URL`. |
| `viewport` | `{"width":1440,"height":810,"dpr":2}` | Desktop viewport. `dpr` is for the live take only; captures are always DPR 3. A 16:9 viewport fills the stage's window exactly. |
| `introSeconds` | `9.6` | Take time spent on the hero before the first scroll. Positions are measured 1.6 s before this, so it must cover the loader. |
| `sections` | required | The scroll path, in order. See below. |
| `hovers` | `[]` | Cursor glides. See below. |
| `blur` | `[]` | CSS selectors whose numbers and currency amounts are blurred (the words stay readable). Put the price elements here unless you are told to show prices. |
| `hide` | `[]` | CSS selectors hidden with `display:none`. `.rv-layer`, `.rv-panel` and `.rv-toggle` (the kit's review tool) are always hidden as well. |
| `accent` | `"#c8784a"` | Hex colour of the slow glow on the stage. Use the site's accent. |
| `phone` | see below | Phone shot timing. |
| `watch` | `null` | Selector of one animated element (a spark, a moving highlight). Its centre and opacity are logged in the take and in every capture, so a shot can `follow` it. |
| `shots` | the default edit | The edit. Leave it out to get the default edit built from `sections` and `hovers`. |
| `duration` | from `shots` | Video length. Defaults to the end of the last shot. |
| `tailSeconds` | `1.5` | Extra take time recorded after the last hold. |

## sections[]

| Key | Default | What it is |
|---|---|---|
| `selector` | required | CSS selector of the section, or `"@bottom"` for the end of the page. |
| `scroll` | required | Seconds to scroll there. About 3 s per screen reads calmly. |
| `hold` | required | Seconds to stay once there. |
| `ease` | `"sine"` | `io` (quad in-out), `sine` or `lin`. Use `lin` for a run of short scrolls through a pinned, scroll-driven section. |
| `align` | `"top"` | Where the section lands: `top` (its top at the top of the screen), `center`, or `end` (its bottom at the bottom of the screen). |
| `offset` | `0` | Pixels added to the scroll position. |

The take starts scrolling at `introSeconds`. Each section adds `scroll` then `hold`, so the timeline is fixed by the config alone. `validate-config.mjs` prints the hold windows when a hover misses them.

## hovers[]

| Key | Default | What it is |
|---|---|---|
| `selector` | required | The element the cursor glides to. Its rect is measured when the glide starts. |
| `startAt` | required | Take time when the glide starts. Put the whole hover (glide plus hold) inside one section's hold. |
| `glideSeconds` | `1.6` | Length of the one smooth glide. |
| `holdSeconds` | `3.5` | How long the cursor stays still on the element. |
| `offset` | `[0,0]` | Pixels from the element's centre to aim at. |

After the hold the cursor glides out of the way over 0.9 s. It shows a hand while it is over the element during its hover, and an arrow otherwise.

## phone

| Key | Default | What it is |
|---|---|---|
| `startOffsetSeconds` | `8` | Seconds after navigation before the phone's take starts. Set it past the loader. |
| `scrollSeconds` | `26` | Phone take time to scroll the whole page, with an in-out ease. |
| `scrollSpeed` | `1.5` | Phone take seconds per video second. |
| `shotSeconds` | `7` | Length of the phone shot in the default edit. |
| `width`, `height` | `390`, `844` | Phone viewport. |

## shots[]

Each shot draws one layer for a window of video time. Desktop shots use layers `A` and `B`; alternate them so neighbouring shots can crossfade. The phone uses `P`.

| Key | For | What it is |
|---|---|---|
| `el` | all | `"A"`, `"B"` or `"P"`. |
| `a`, `b` | all | The shot's window, in shifted video time (video time plus `off`). It fades in over 0.5 s after `a` and out over 0.5 s before `b`. |
| `off` | all | Shift added to video time inside this shot (default 0). Use it to move a run of shots in the film without retiming them. |
| `O` | desktop | Capture offset: capture time = video time + `O`. Keep each shot's `O` more than 0.5 above the previous desktop shot's, so crossfade frames don't collide. |
| `r` | desktop | `[[v, takeTime], …]`, piecewise-linear map from shifted video time to take time. A slower slope is slow motion. |
| `ro` | desktop | Seconds added to the take time (default 0). |
| `cur` | desktop | `[showAt, hideAt]` video times for the cursor. `[99, 99]` hides it. |
| `ph` | phone | `[phoneStartTime, speed]` (default `[1, 1]`). |
| `cam` | all | Camera keys `[[v, key], …]` in time order. |
| `interp` | all | `"ease"` (cubic in-out between keys, the default) or `"smooth"` (one smooth curve through all keys). |
| `follow` | desktop | `{until, blend, s, rx, ry}`: follow the `watch` element at scale `s` until video time `until`, then blend into the shot's keys over `blend` seconds (default 1.3). |

A camera key is `{s, x, y, rx, ry, rz, focus}`. `s` is the scale (1 = the window at its resting size, 1.2 fills the frame), `x`/`y` are pixels on the stage, `rx`/`ry`/`rz` are degrees. `focus` replaces `x`/`y` and centres a point: `[x, y]` in viewport pixels, `"center"`, or `"hover:N"` for the rect of `hovers[N]`.

Print the default edit with `node <skill>/scripts/validate-config.mjs --shots` and edit it from there. Example desktop shot with a hover push:

```json
{ "el": "B", "a": 8.8, "b": 21.2, "O": 0.8, "r": [[8.8, 9.6], [21.2, 21.8]], "cur": [14.6, 99], "interp": "smooth",
  "cam": [[8.8, {"s": 0.8, "x": 40, "y": 40, "rx": 32, "rz": -12}], [12.8, {"s": 1.13, "ry": -11}],
          [17.7, {"focus": "hover:0", "s": 1.68, "rx": 2, "ry": -3}], [21.2, {"focus": "hover:0", "s": 1.8, "rx": 2, "ry": -3}]] }
```
